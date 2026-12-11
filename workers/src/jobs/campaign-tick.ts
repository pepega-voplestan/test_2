import { Worker, type Job } from "bullmq";
import { Prisma, type PrismaClient } from "@prisma/client";
import { prisma } from "../db.js";
import { redisConnection } from "../redis.js";
import { sendCampaignAdminAlert } from "../helpers/campaign-mail.js";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";

/*
 * Winter Sale Wheel housekeeping, every 5 minutes (specs/013-winter-sale-wheel, R9).
 * Each step is due-driven and idempotent, so a missed run simply catches up on the next one.
 * Claim rules mirror api/src/helpers/campaign-claims.js, which is the authority.
 */

export const LOCK_GRACE_MS = 2 * 60_000; // lets a spin started just before midnight commit first
export const DIGEST_HOUR_MSK = 10;
export const TIMING_MIN_DAYS = 5;
const SYSTEM_ACTOR = "system:campaign-tick";
const HOUR = 3600_000;

export interface TickCampaign {
  id: string;
  play_starts_at: Date;
  play_ends_at: Date;
  lock_at: Date;
  choice_deadline_at: Date;
  sale_ends_at: Date;
  account_cutoff_at: Date;
  grand_prize_cap_cents: number;
  locked_at: Date | null;
  closed_at: Date | null;
}

export interface Tier {
  id: string;
  threshold: number;
  cap_cents: number;
}

export type MailKind = "digest" | "locked" | "deadline" | "three_hours";
export interface MailDue {
  kind: MailKind;
  key: string;
}

const MOSCOW = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

export function moscowParts(date: Date): { day: string; hour: number; minute: string } {
  const p = Object.fromEntries(MOSCOW.formatToParts(date).map((x) => [x.type, x.value]));
  return { day: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour), minute: `${p.hour}:${p.minute}` };
}

/* ───────────────────────────── pure decisions ───────────────────────────── */

export function dueSteps(campaign: TickCampaign, now: Date): { lock: boolean; close: boolean; timingScan: boolean } {
  return {
    lock: !campaign.locked_at && now.getTime() >= campaign.lock_at.getTime() + LOCK_GRACE_MS,
    close: !campaign.closed_at && now >= campaign.sale_ends_at,
    timingScan: now >= campaign.play_starts_at && now < campaign.play_ends_at,
  };
}

/** Scheduled admin emails due now; `campaign_mail_log` makes each go out at most once. */
export function dueMails(campaign: TickCampaign, now: Date, lockedAt: Date | null): MailDue[] {
  const due: MailDue[] = [];
  const { day, hour } = moscowParts(now);
  if (now >= campaign.play_starts_at && now < campaign.play_ends_at && hour >= DIGEST_HOUR_MSK) {
    due.push({ kind: "digest", key: day });
  }
  if (lockedAt && now < campaign.sale_ends_at) {
    due.push({ kind: "locked", key: "once" });
    if (now >= campaign.choice_deadline_at) due.push({ kind: "deadline", key: "once" });
    if (now.getTime() >= campaign.sale_ends_at.getTime() - 3 * HOUR) due.push({ kind: "three_hours", key: "once" });
  }
  return due;
}

export function tierFor(points: number, tiers: Tier[]): Tier | null {
  let reached: Tier | null = null;
  for (const t of [...tiers].sort((a, b) => a.threshold - b.threshold)) if (points >= t.threshold) reached = t;
  return reached;
}

export interface Standing {
  userId: string;
  points: number;
  lastSpinAt: Date;
  steamUrl: string;
  eligible: boolean;
}

export interface PlannedClaim {
  userId: string;
  tierId: string;
  steamUrl: string;
  isGrandPrize: boolean;
}

/**
 * Who gets which tier at lock, and the grand prize: the top eligible total, a tie going to
 * whoever reached it first (the time of their latest spin).
 */
export function planLock(standings: Standing[], tiers: Tier[]): PlannedClaim[] {
  const ranked = standings
    .filter((s) => s.eligible && tierFor(s.points, tiers))
    .sort((a, b) => b.points - a.points || a.lastSpinAt.getTime() - b.lastSpinAt.getTime());
  return ranked.map((s, i) => ({
    userId: s.userId,
    tierId: tierFor(s.points, tiers)!.id,
    steamUrl: s.steamUrl,
    isGrandPrize: i === 0,
  }));
}

export function expectedCostCents(planned: PlannedClaim[], tiers: Tier[], grandPrizeCapCents: number): number {
  const cap = new Map(tiers.map((t) => [t.id, t.cap_cents]));
  return planned.reduce((sum, c) => sum + (c.isGrandPrize ? grandPrizeCapCents : cap.get(c.tierId) ?? 0), 0);
}

/** Pairs of users who spun in the same Moscow minute on at least `minDays` days. */
export function findTimingPairs(spins: { userId: string; at: Date }[], minDays = TIMING_MIN_DAYS): [string, string][] {
  const byDayMinute = new Map<string, string[]>();
  for (const s of spins) {
    const { day, minute } = moscowParts(s.at);
    const k = `${day} ${minute}`;
    byDayMinute.set(k, [...(byDayMinute.get(k) ?? []), s.userId]);
  }
  const pairDays = new Map<string, number>();
  for (const users of byDayMinute.values()) {
    const unique = [...new Set(users)].sort();
    for (let i = 0; i < unique.length; i++)
      for (let j = i + 1; j < unique.length; j++) {
        const key = `${unique[i]}:${unique[j]}`;
        pairDays.set(key, (pairDays.get(key) ?? 0) + 1);
      }
  }
  return [...pairDays.entries()]
    .filter(([, days]) => days >= minDays)
    .map(([key]) => key.split(":") as [string, string]);
}

/* ─────────────────────────────── database ─────────────────────────────── */

type Db = PrismaClient | Prisma.TransactionClient;

export class WheelStepError extends Error {
  constructor(public step: "lock" | "close", cause: unknown) {
    super(`wheel ${step} step failed: ${(cause as Error)?.message ?? cause}`, { cause });
  }
}

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002";
}

async function standingsFor(db: Db, campaign: TickCampaign): Promise<Standing[]> {
  const totals = await db.campaignPlay.groupBy({
    by: ["user_id"],
    where: { campaign_id: campaign.id },
    _sum: { points: true },
    _max: { created_at: true },
  });
  if (totals.length === 0) return [];
  const userIds = totals.map((t) => t.user_id);
  const [users, participants, qualifying] = await Promise.all([
    db.user.findMany({ where: { id: { in: userIds } }, select: { id: true, is_banned: true, created_at: true } }),
    db.campaignParticipant.findMany({ where: { campaign_id: campaign.id, user_id: { in: userIds } } }),
    db.shout.findMany({
      where: { user_id: { in: userIds }, is_deleted: 0, created_at: { lt: campaign.account_cutoff_at } },
      distinct: ["user_id"],
      select: { user_id: true },
    }),
  ]);
  const user = new Map(users.map((u) => [u.id, u]));
  const steam = new Map(participants.map((p) => [p.user_id, p.steam_url]));
  const shoutOk = new Set(qualifying.map((s) => s.user_id));
  return totals.map((t) => {
    const u = user.get(t.user_id);
    return {
      userId: t.user_id,
      points: t._sum.points ?? 0,
      lastSpinAt: t._max.created_at ?? new Date(0),
      steamUrl: steam.get(t.user_id) ?? "",
      eligible:
        !!u && !u.is_banned && u.created_at < campaign.account_cutoff_at && shoutOk.has(t.user_id) && steam.has(t.user_id),
    };
  });
}

/** Returns false when another run already locked the campaign. */
export async function runLock(db: PrismaClient, campaign: TickCampaign, tiers: Tier[], now: Date): Promise<boolean> {
  return db.$transaction(
    async (tx) => {
      const { count } = await tx.campaign.updateMany({ where: { id: campaign.id, locked_at: null }, data: { locked_at: now } });
      if (count !== 1) return false;

      const planned = planLock(await standingsFor(tx, campaign), tiers);
      // Oldest first, so each player maps to their latest claim, as the API's latestClaim does.
      const existing = await tx.campaignClaim.findMany({ where: { campaign_id: campaign.id }, orderBy: { created_at: "asc" } });
      const byUser = new Map(existing.map((c) => [c.user_id, c]));
      let needGame = 0;

      for (const p of planned) {
        const prize = { tier_id: p.tierId, steam_url: p.steamUrl, is_grand_prize: p.isGrandPrize };
        const data = { status: "locked", ...prize };
        const claim = byUser.get(p.userId);
        if (claim) {
          // open → locked. A claim sent back before the lock still waits for a new game, but gets its
          // tier now: its re-pick then lands in locked. Anything else was decided already.
          await tx.campaignClaim.updateMany({ where: { id: claim.id, status: "open" }, data });
          await tx.campaignClaim.updateMany({ where: { id: claim.id, status: "sent_back" }, data: prize });
        } else {
          await tx.campaignClaim.create({ data: { campaign_id: campaign.id, user_id: p.userId, ...data } });
        }
        if (!claim?.steam_app_id) {
          needGame++;
          await tx.notification.create({ data: { user_id: p.userId, actor_id: SYSTEM_USER_ID, type: "campaign_claim_pick_game" } });
        }
      }

      await tx.campaignAuditLog.create({
        data: {
          campaign_id: campaign.id,
          actor: SYSTEM_ACTOR,
          action: "lock",
          target_type: "Campaign",
          target_id: campaign.id,
          details: { claims: planned.length, needGame, grandPrizeUserId: planned[0]?.userId ?? null },
        },
      });
      return true;
    },
    { timeout: 60_000 }
  );
}

export async function runClose(db: PrismaClient, campaign: TickCampaign, now: Date): Promise<boolean> {
  return db.$transaction(async (tx) => {
    const { count } = await tx.campaign.updateMany({ where: { id: campaign.id, closed_at: null }, data: { closed_at: now } });
    if (count !== 1) return false;
    const forfeited = await tx.campaignClaim.updateMany({
      where: { campaign_id: campaign.id, status: { in: ["open", "locked", "sent_back"] } },
      data: { status: "forfeited" },
    });
    await tx.campaignAuditLog.create({
      data: {
        campaign_id: campaign.id,
        actor: SYSTEM_ACTOR,
        action: "close",
        target_type: "Campaign",
        target_id: campaign.id,
        details: { forfeited: forfeited.count },
      },
    });
    return true;
  });
}

/** Claims the mail-log slot first, so concurrent ticks cannot both send. */
export async function sendOnce(
  db: PrismaClient,
  campaignId: string,
  kind: string,
  key: string,
  send: () => Promise<boolean>
): Promise<boolean> {
  // Checked first only to keep the log quiet on every tick; the unique constraint below is the real guard.
  if (await db.campaignMailLog.findUnique({ where: { campaign_id_kind_key: { campaign_id: campaignId, kind, key } } })) return false;
  let row;
  try {
    row = await db.campaignMailLog.create({ data: { campaign_id: campaignId, kind, key } });
  } catch (err) {
    if (isUniqueViolation(err)) return false;
    throw err;
  }
  const ok = await send();
  if (!ok) await db.campaignMailLog.update({ where: { id: row.id }, data: { ok: false } });
  return true;
}

const eurText = (cents: number) => `${Math.round(cents / 100)} €`;

async function mailContent(db: PrismaClient, campaign: TickCampaign, tiers: Tier[], kind: MailKind, now: Date) {
  if (kind === "digest") {
    const standings = await standingsFor(db, campaign);
    const planned = planLock(standings, tiers);
    const { day } = moscowParts(now);
    const spinsToday = await db.campaignPlay.count({ where: { campaign_id: campaign.id, day: new Date(`${day}T00:00:00.000Z`) } });
    const perTier = [...tiers]
      .sort((a, b) => a.threshold - b.threshold)
      .map((t) => `до ${eurText(t.cap_cents)}: ${planned.filter((p) => p.tierId === t.id).length}`);
    const leader = planned[0] ? await db.user.findUnique({ where: { id: planned[0].userId }, select: { username: true } }) : null;
    return {
      title: `Сводка за ${day}`,
      lines: [
        `Участников: ${standings.length}`,
        `Вращений сегодня: ${spinsToday}`,
        `Уровни — ${perTier.join(", ")}`,
        `Лидер: ${leader?.username ?? "—"}`,
        `Ожидаемые расходы: ${eurText(expectedCostCents(planned, tiers, campaign.grand_prize_cap_cents))}`,
      ],
    };
  }
  const claims = await db.campaignClaim.findMany({ where: { campaign_id: campaign.id }, include: { tier: true } });
  const toGift = claims.filter((c) => c.status === "locked" && c.steam_app_id);
  const capOf = (c: (typeof claims)[number]) => (c.is_grand_prize ? campaign.grand_prize_cap_cents : c.tier?.cap_cents ?? 0);
  if (kind === "locked") {
    return {
      title: "Уровни зафиксированы",
      lines: [
        ...[...tiers]
          .sort((a, b) => a.threshold - b.threshold)
          .map((t) => `до ${eurText(t.cap_cents)}: ${claims.filter((c) => c.tier_id === t.id && !c.is_grand_prize).length}`),
        `Главный приз: ${claims.some((c) => c.is_grand_prize) ? "назначен" : "нет"}`,
        `Без выбранной игры: ${claims.filter((c) => c.status === "locked" && !c.steam_app_id).length}`,
      ],
    };
  }
  if (kind === "deadline") {
    return {
      title: `Дедлайн выбора: ${toGift.length} подарков на ${eurText(toGift.reduce((s, c) => s + capOf(c), 0))}`,
      lines: ["Срок выбора игры прошёл. Очередь вручения — в админке."],
    };
  }
  const unsent = claims.filter((c) => c.status === "locked" || c.status === "sent_back").length;
  return {
    title: `До конца распродажи 3 часа: не отправлено ${unsent}`,
    lines: ["После окончания распродажи неврученные подарки сгорят."],
  };
}

async function scanTiming(db: PrismaClient, campaign: TickCampaign): Promise<void> {
  const spins = await db.campaignPlay.findMany({ where: { campaign_id: campaign.id }, select: { user_id: true, created_at: true } });
  const known = new Set(
    (await db.campaignFlag.findMany({ where: { campaign_id: campaign.id, kind: "timing" }, select: { key: true } })).map((f) => f.key)
  );
  for (const pair of findTimingPairs(spins.map((s) => ({ userId: s.user_id, at: s.created_at })))) {
    if (known.has(pair.join(":"))) continue;
    try {
      const flag = await db.campaignFlag.create({
        data: { campaign_id: campaign.id, kind: "timing", key: pair.join(":"), user_ids: pair },
      });
      const users = await db.user.findMany({ where: { id: { in: pair } }, select: { username: true } });
      await sendCampaignAdminAlert(`Синхронные вращения: ${users.map((u) => u.username).join(", ")}`, [
        `Эти аккаунты крутят колесо в одну и ту же минуту не меньше ${TIMING_MIN_DAYS} дней. Это только сигнал для проверки.`,
      ], `/admin/resources/CampaignFlag/records/${flag.id}/show`);
    } catch (err) {
      if (!isUniqueViolation(err)) throw err;
    }
  }
}

export async function tick(db: PrismaClient = prisma, now: Date = new Date()): Promise<void> {
  const campaigns = await db.campaign.findMany({ where: { closed_at: null }, include: { tiers: true } });
  for (const campaign of campaigns) {
    const due = dueSteps(campaign, now);
    let lockedAt = campaign.locked_at;
    if (due.lock) {
      try {
        if (await runLock(db, campaign, campaign.tiers, now)) lockedAt = now;
      } catch (err) {
        throw new WheelStepError("lock", err);
      }
    }
    if (due.close && lockedAt) {
      try {
        await runClose(db, campaign, now);
      } catch (err) {
        throw new WheelStepError("close", err);
      }
    }
    for (const mail of dueMails(campaign, now, lockedAt)) {
      await sendOnce(db, campaign.id, mail.kind, mail.key, async () => {
        const { title, lines } = await mailContent(db, campaign, campaign.tiers, mail.kind, now);
        return sendCampaignAdminAlert(title, lines, "/admin/pages/campaigns");
      });
    }
    if (due.timingScan) await scanTiming(db, campaign);
  }
}

/** On the final failed attempt, alert once per step (not every 5 minutes). */
export async function alertStepFailure(db: PrismaClient, job: Job | undefined, err: Error): Promise<void> {
  if (!(err instanceof WheelStepError) || !job) return;
  if (job.attemptsMade < (job.opts.attempts ?? 1)) return;
  const campaigns = await db.campaign.findMany({ where: { closed_at: null }, select: { id: true } });
  for (const { id } of campaigns) {
    await sendOnce(db, id, `fail_${err.step}`, "once", () =>
      sendCampaignAdminAlert(err.step === "lock" ? "Сбой шага блокировки" : "Сбой шага закрытия", [err.message])
    );
  }
}

export function createCampaignTickWorker(): Worker {
  const worker = new Worker("campaign-tick", () => tick(), { connection: redisConnection });
  worker.on("failed", (job, err) => {
    alertStepFailure(prisma, job, err).catch((e) => console.error("[wheel-tick] Failure alert failed:", e));
  });
  return worker;
}
