/**
 * event-phase (every minute, contracts/admin-and-jobs.md):
 *   1. fix awards once the active phase has ended (ends_at)
 *   2. forfeit what is still undelivered at «Получить приз до» (claim_ends_at)
 * Each step is guarded by its marker (awards_fixed_at, unclaimed_forfeited_at), so a
 * second run, or a missed minute caught up later, changes nothing (FR-039). The API never
 * depends on these having run: its phase checks use the dates alone.
 */
import { Worker } from "bullmq";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../db.js";
import { redisConnection } from "../redis.js";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";
import { evaluateEligibility, countQualifyingShouts, type Eligibility } from "../helpers/event-eligibility.js";
import { lockEventFix, dbNow } from "../helpers/event-locks.js";

const TX = { timeout: 60_000, maxWait: 30_000 };

type Tx = Prisma.TransactionClient;
type Prize = Prisma.EventPrizeGetPayload<object>;
type AwardRule = { type: "milestone"; threshold: number } | { type: "top"; rank: number };

const rule = (p: Prize) => p.award_rule as AwardRule;

async function takeStock(tx: Tx, prize: Prize): Promise<boolean> {
  if (prize.quantity == null) return true;
  const { count } = await tx.eventPrize.updateMany({ where: { id: prize.id, remaining: { gt: 0 } }, data: { remaining: { decrement: 1 } } });
  return count === 1;
}

/** Fix one event's awards. Returns the number created, or null when skipped. */
export async function fixAwards(prisma: PrismaClient, eventId: string): Promise<number | null> {
  return prisma.$transaction(async (tx) => {
    await lockEventFix(tx, eventId);
    const event = await tx.event.findUnique({ where: { id: eventId }, include: { prizes: { where: { retired_at: null } } } });
    if (!event || event.awards_fixed_at || !event.starts_at || !event.ends_at) return null;
    const now = await dbNow(tx);
    if (now < event.ends_at) return null;

    const eligibility = event.eligibility as Eligibility;
    const participants = await tx.eventParticipant.findMany({
      where: { event_id: eventId, user_id: { not: SYSTEM_USER_ID } },
      include: { user: { select: { id: true, created_at: true, is_banned: true } } },
    });
    const pool = [];
    for (const p of participants) {
      const shoutCount = await countQualifyingShouts(tx, p.user_id, eligibility);
      if (evaluateEligibility(eligibility, { user: p.user, shoutCount }).eligible) pool.push(p);
    }
    pool.sort(
      (a, b) =>
        b.points - a.points ||
        (a.reached_points_at?.getTime() ?? Infinity) - (b.reached_points_at?.getTime() ?? Infinity) ||
        a.joined_at.getTime() - b.joined_at.getTime(),
    );

    const tops = event.prizes.filter((p) => rule(p).type === "top").sort((a, b) => (rule(a) as { rank: number }).rank - (rule(b) as { rank: number }).rank);
    const milestones = event.prizes
      .filter((p) => rule(p).type === "milestone")
      .sort((a, b) => (rule(b) as { threshold: number }).threshold - (rule(a) as { threshold: number }).threshold);

    const assigned = new Map<string, Prize>();
    let next = 0;
    for (const prize of tops) {
      if (next >= pool.length) break;
      if (await takeStock(tx, prize)) assigned.set(pool[next++].user_id, prize);
    }
    for (const p of pool) {
      if (assigned.has(p.user_id)) continue;
      for (const m of milestones) {
        if ((rule(m) as { threshold: number }).threshold > p.points) continue;
        // Out of stock: fall to the next lower milestone that has some (FR-030).
        if (await takeStock(tx, m)) {
          assigned.set(p.user_id, m);
          break;
        }
      }
    }

    let created = 0;
    for (const p of pool) {
      const prize = assigned.get(p.user_id);
      if (!prize) continue;
      const award = await tx.eventAward.create({
        data: {
          event_id: eventId,
          user_id: p.user_id,
          prize_id: prize.id,
          status: "pending_choice",
          target: p.kind_data as Prisma.InputJsonValue,
        },
      });
      created++;
      // Same payload shape as the API's notificationPayloadSchemas.event_award_pending.
      await tx.notification.create({
        data: { user_id: p.user_id, actor_id: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: award.id } },
      });
    }

    await tx.event.update({ where: { id: eventId }, data: { awards_fixed_at: now } });
    return created;
  }, TX);
}

/**
 * At «Получить приз до» every live award is forfeited with its stock returned, and the
 * event is hidden. No notification (FR-050).
 */
export async function forfeitUnclaimed(prisma: PrismaClient, eventId: string): Promise<number | null> {
  return prisma.$transaction(async (tx) => {
    await lockEventFix(tx, eventId);
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event || !event.awards_fixed_at || event.unclaimed_forfeited_at || !event.claim_ends_at) return null;
    const now = await dbNow(tx);
    if (now < event.claim_ends_at) return null;
    const live = await tx.eventAward.findMany({
      where: { event_id: eventId, status: { in: ["pending_choice", "chosen", "rejected"] } },
      select: { id: true, prize_id: true },
    });
    if (live.length > 0) {
      await tx.eventAward.updateMany({
        where: { id: { in: live.map((a) => a.id) } },
        data: { status: "forfeited", forfeit_reason: "claim_expired", reason: "Срок получения приза истёк" },
      });
      const perPrize = new Map<string, number>();
      for (const a of live) perPrize.set(a.prize_id, (perPrize.get(a.prize_id) ?? 0) + 1);
      for (const [prizeId, n] of perPrize) {
        await tx.eventPrize.updateMany({ where: { id: prizeId, remaining: { not: null } }, data: { remaining: { increment: n } } });
      }
    }
    await tx.event.update({ where: { id: eventId }, data: { unclaimed_forfeited_at: now } });
    return live.length;
  }, TX);
}

export async function runEventPhase(prisma: PrismaClient, now: Date = new Date()) {
  const toFix = await prisma.event.findMany({ where: { starts_at: { not: null }, awards_fixed_at: null, ends_at: { lte: now } }, select: { id: true } });
  const toForfeit = await prisma.event.findMany({
    where: { awards_fixed_at: { not: null }, unclaimed_forfeited_at: null, claim_ends_at: { lte: now } },
    select: { id: true },
  });
  const result = { fixed: 0, forfeited: 0 };
  for (const { id } of toFix) {
    const n = await fixAwards(prisma, id);
    if (n != null) {
      result.fixed++;
      console.log(`[event-phase] Fixed ${n} award(s) for event ${id}`);
    }
  }
  for (const { id } of toForfeit) {
    const n = await forfeitUnclaimed(prisma, id);
    if (n != null) {
      result.forfeited++;
      console.log(`[event-phase] Forfeited ${n} unclaimed award(s) for event ${id}`);
    }
  }
  return result;
}

export function createEventPhaseWorker(): Worker {
  return new Worker("event-phase", () => runEventPhase(defaultPrisma), { connection: redisConnection });
}
