/**
 * Winter Sale Wheel admin actions. Plain functions returning { ok, message } so AdminJS
 * (api/src/admin.js) only adapts them; every claim status change goes through
 * helpers/campaign-claims.js and is audited.
 */
import { prisma as defaultPrisma } from "./db.js";
import { broadcastToUser } from "./sse.js";
import { utcTimestamp } from "./helpers/common.js";
import { canTransition, deliveryBlocker, transition, FINAL_STATUSES } from "./helpers/campaign-claims.js";
import { audit } from "./helpers/campaign-audit.js";
import { withCampaignLocks, steamLock } from "./helpers/campaign-locks.js";
import { fetchSteamAppEur } from "./helpers/steam-price.js";
import { resolveSteamKey } from "./helpers/steam-key.js";
import { SYSTEM_USER_ID } from "./helpers/system-user.js";
import { rankParticipants, pointsByUser, currentTier, campaignPhase } from "./helpers/campaigns.js";

const fail = (message) => ({ ok: false, message });
const done = (message) => ({ ok: true, message });
const eur = (cents) => `${(cents / 100).toFixed(2).replace(".", ",")} €`;
/** Whole euros without decimals (caps), cents otherwise (prices): «до 5 €», «4,99 €». */
const eurShort = (cents) => (cents % 100 === 0 ? `${cents / 100} €` : eur(cents));

async function loadClaim(prisma, claimId) {
  return prisma.campaignClaim.findUnique({
    where: { id: claimId },
    include: { tier: true, campaign: true, user: { select: { id: true, username: true, is_banned: true } } },
  });
}

async function notifyOwner(prisma, userId, type) {
  const n = await prisma.notification.create({
    data: { user_id: userId, actor_id: SYSTEM_USER_ID, type },
    include: { actor: { select: { username: true, avatar: true } } },
  });
  broadcastToUser(userId, "notification", {
    id: n.id,
    type,
    actor: { id: SYSTEM_USER_ID, name: n.actor.username, avatar: n.actor.avatar },
    shoutId: null,
    commentId: null,
    isRead: false,
    timestamp: utcTimestamp(n.created_at),
  });
}

/** The cap a claim is judged against: the grand prize, its locked tier, or (before the lock) its points' tier. */
async function capCentsForClaim(prisma, claim, points) {
  if (claim.is_grand_prize) return claim.campaign.grand_prize_cap_cents;
  if (claim.tier) return claim.tier.cap_cents;
  const tiers = await prisma.campaignTier.findMany({ where: { campaign_id: claim.campaign_id }, orderBy: { threshold: "asc" } });
  const pts = points ?? (await pointsByUser(prisma, claim.campaign_id, [claim.user_id])).get(claim.user_id)?.points ?? 0;
  return currentTier(pts, tiers)?.cap_cents ?? null;
}

async function storeAppInfo(prisma, claim, app, admin) {
  await prisma.campaignClaim.update({
    where: { id: claim.id },
    data: { steam_app_name: app.name, price_cents: app.cents, price_currency: app.currency, price_checked_at: new Date() },
  });
  await audit(prisma, {
    campaignId: claim.campaign_id, actor: admin, action: "claim.check_price", targetType: "CampaignClaim", targetId: claim.id,
    details: app,
  });
}

export async function checkPrice({ claimId, admin }, prisma = defaultPrisma) {
  const claim = await loadClaim(prisma, claimId);
  if (!claim) return fail("Заявка не найдена");
  if (!claim.steam_app_id) return fail("Игра не выбрана");
  const app = await fetchSteamAppEur(claim.steam_app_id);
  if (!app) return fail("Не удалось получить данные игры в магазине Steam (EUR)");
  await storeAppInfo(prisma, claim, app, admin);
  if (app.cents == null) return done(`${app.name}: цена в EUR не найдена (бесплатная или недоступна)`);
  const cap = await capCentsForClaim(prisma, claim);
  if (cap != null && app.cents > cap) return fail(`${app.name}: ${eur(app.cents)} — выше лимита ${eur(cap)}`);
  return done(`${app.name}: ${eur(app.cents)}${cap != null ? ` (лимит ${eur(cap)})` : ""}`);
}

/**
 * One click for the whole queue: every non-final claim with a game. Each app is fetched once
 * and requests are spaced out, so a few dozen claims stay well under Steam's rate limit.
 */
export async function checkAllPrices({ admin, delayMs = 300 }, prisma = defaultPrisma) {
  const claims = await prisma.campaignClaim.findMany({
    where: { status: { notIn: FINAL_STATUSES }, steam_app_id: { not: null } },
    include: { tier: true, campaign: true },
  });
  if (claims.length === 0) return done("Нет заявок с выбранной игрой");
  const apps = new Map();
  for (const id of new Set(claims.map((c) => c.steam_app_id))) {
    if (apps.size > 0 && delayMs > 0) await new Promise((r) => setTimeout(r, delayMs));
    apps.set(id, await fetchSteamAppEur(id));
  }
  let checked = 0, overCap = 0, failed = 0;
  for (const claim of claims) {
    const app = apps.get(claim.steam_app_id);
    if (!app) { failed++; continue; }
    await storeAppInfo(prisma, claim, app, admin);
    checked++;
    const cap = await capCentsForClaim(prisma, claim);
    if (app.cents != null && cap != null && app.cents > cap) overCap++;
  }
  const parts = [`Проверено заявок: ${checked}`, `выше лимита: ${overCap}`];
  if (failed) parts.push(`не удалось получить: ${failed}`);
  return { ok: failed === 0, message: parts.join(", ") };
}

/** Adds readable columns for the claims list: player, points, prize, game, price vs cap. */
export async function decorateClaims(records, prisma = defaultPrisma) {
  if (records.length === 0) return records;
  const ids = records.map((r) => r.params.id);
  const claims = await prisma.campaignClaim.findMany({
    where: { id: { in: ids } },
    include: { tier: true, campaign: true, user: { select: { username: true, is_banned: true } } },
  });
  const byId = new Map(claims.map((c) => [c.id, c]));
  const campaignIds = [...new Set(claims.map((c) => c.campaign_id))];
  const totals = new Map();
  for (const cid of campaignIds) {
    for (const [uid, v] of await pointsByUser(prisma, cid, claims.filter((c) => c.campaign_id === cid).map((c) => c.user_id))) {
      totals.set(`${cid}:${uid}`, v.points);
    }
  }
  for (const r of records) {
    const c = byId.get(r.params.id);
    if (!c) continue;
    const points = totals.get(`${c.campaign_id}:${c.user_id}`) ?? 0;
    const cap = await capCentsForClaim(prisma, c, points);
    r.params.owner = c.user.is_banned ? `${c.user.username} (Заблокирован)` : c.user.username;
    r.params.points = points;
    r.params.prize = c.is_grand_prize ? `Главный приз до ${eurShort(cap)}` : cap != null ? `до ${eurShort(cap)}` : "—";
    r.params.game = c.steam_app_id ? c.steam_app_name ?? `app ${c.steam_app_id}` : "не выбрана";
    r.params.price = c.price_cents == null
      ? "не проверена"
      : `${eur(c.price_cents)}${cap != null && c.price_cents > cap ? " — выше лимита!" : ""}`;
  }
  return records;
}

export async function markProfileChecked({ claimId, admin }, prisma = defaultPrisma) {
  const claim = await loadClaim(prisma, claimId);
  if (!claim) return fail("Заявка не найдена");
  if (FINAL_STATUSES.includes(claim.status)) return fail("Заявка уже закрыта");
  await prisma.campaignClaim.update({ where: { id: claim.id }, data: { profile_checked_at: new Date() } });
  await audit(prisma, {
    campaignId: claim.campaign_id, actor: admin, action: "claim.profile_checked", targetType: "CampaignClaim", targetId: claim.id,
    details: { note: claim.profile_checked_note ?? null },
  });
  return done("Профиль Steam отмечен как проверенный");
}

export async function deliver({ claimId, admin }, prisma = defaultPrisma) {
  const claim = await loadClaim(prisma, claimId);
  if (!claim) return fail("Заявка не найдена");
  if (claim.status !== "locked") return fail("Вручить можно только зафиксированную заявку");
  const blocker = deliveryBlocker(claim, { tier: claim.tier, ownerBanned: !!claim.user.is_banned });
  if (blocker) return fail(blocker);
  await prisma.$transaction(async (tx) => {
    await transition(tx, claim, "deliver", { handled_at: new Date() });
    await audit(tx, {
      campaignId: claim.campaign_id, actor: admin, action: "claim.deliver", targetType: "CampaignClaim", targetId: claim.id,
      details: { steam_app_url: claim.steam_app_url, steam_url: claim.steam_url },
    });
  });
  await notifyOwner(prisma, claim.user_id, "campaign_claim_delivered");
  return done(`Подарок для ${claim.user.username} отмечен как врученный`);
}

/** Asks the player to pick another game. The reason is shown to them on the wheel page. */
export async function sendBack({ claimId, admin, reason }, prisma = defaultPrisma) {
  const claim = await loadClaim(prisma, claimId);
  if (!claim) return fail("Заявка не найдена");
  const why = reason?.trim();
  if (!why) return fail("Укажите причину — игрок увидит её на странице колеса");
  if (!canTransition(claim.status, "sendBack")) return fail("Эта заявка уже закрыта или уже ждёт новую игру");
  await prisma.$transaction(async (tx) => {
    await transition(tx, claim, "sendBack", { reason: why, handled_at: new Date() });
    await audit(tx, {
      campaignId: claim.campaign_id, actor: admin, action: "claim.send_back", targetType: "CampaignClaim", targetId: claim.id,
      details: { reason: why },
    });
  });
  await notifyOwner(prisma, claim.user_id, "campaign_claim_sent_back");
  return done(`${claim.user.username} попросили выбрать другую игру: ${why}`);
}

/**
 * Moves the grand prize to the next-ranked eligible claim. The former winner falls back to
 * their own tier gift (which still goes through the normal checks).
 */
export async function handOverGrandPrize({ claimId, admin }, prisma = defaultPrisma) {
  const claim = await loadClaim(prisma, claimId);
  if (!claim) return fail("Заявка не найдена");
  if (!claim.is_grand_prize) return fail("Эта заявка не главный приз");
  if (FINAL_STATUSES.includes(claim.status)) return fail("Заявка уже закрыта");

  const candidates = await prisma.campaignClaim.findMany({
    where: { campaign_id: claim.campaign_id, id: { not: claim.id }, status: { in: ["locked", "sent_back"] }, user: { is_banned: 0 } },
    select: { id: true, user_id: true },
  });
  const byUser = new Map(candidates.map((c) => [c.user_id, c]));
  const next = (await rankParticipants(prisma, claim.campaign_id)).find((r) => byUser.has(r.userId));
  if (!next) return fail("Нет следующего подходящего участника");
  const nextClaim = byUser.get(next.userId);

  await prisma.$transaction(async (tx) => {
    await tx.campaignClaim.update({ where: { id: claim.id }, data: { is_grand_prize: false, profile_checked_at: null } });
    await tx.campaignClaim.update({ where: { id: nextClaim.id }, data: { is_grand_prize: true, profile_checked_at: null } });
    await audit(tx, {
      campaignId: claim.campaign_id, actor: admin, action: "grand_prize.handover", targetType: "CampaignClaim", targetId: claim.id,
      details: { from: claim.user_id, to: next.userId },
    });
  });
  return done(`Главный приз передан: ${next.username}`);
}

export async function approveSteamChange({ requestId, admin }, prisma = defaultPrisma) {
  const request = await prisma.steamLinkChangeRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== "pending") return fail("Запрос уже обработан");
  if (!request.new_url) return fail("Ссылка удалена — одобрять нечего. Отклоните запрос или дождитесь новой ссылки");
  const steamKey = await resolveSteamKey(request.new_url);
  if (!steamKey) return fail("Новая ссылка не похожа на профиль Steam");

  const approved = await withCampaignLocks(prisma, [steamLock(request.campaign_id, steamKey)], async (tx) => {
    const { accounts_per_steam } = await tx.campaign.findUnique({ where: { id: request.campaign_id } });
    const sharing = await tx.campaignParticipant.count({
      where: { campaign_id: request.campaign_id, steam_key: steamKey, user_id: { not: request.user_id } },
    });
    if (sharing >= accounts_per_steam) return false;
    await tx.campaignParticipant.update({
      where: { campaign_id_user_id: { campaign_id: request.campaign_id, user_id: request.user_id } },
      data: { steam_url: request.new_url, steam_key: steamKey },
    });
    await tx.campaignClaim.updateMany({
      where: { campaign_id: request.campaign_id, user_id: request.user_id, status: { notIn: FINAL_STATUSES } },
      data: { steam_url: request.new_url },
    });
    await tx.steamLinkChangeRequest.update({ where: { id: request.id }, data: { status: "approved", decided_at: new Date() } });
    await audit(tx, {
      campaignId: request.campaign_id, actor: admin, action: "steam_change.approve", targetType: "SteamLinkChangeRequest",
      targetId: request.id, details: { old_url: request.old_url, new_url: request.new_url },
    });
    return true;
  });
  if (!approved) return fail("Этот аккаунт Steam уже участвует под другим пользователем");
  return done("Смена Steam одобрена — подарок уйдёт на новый профиль");
}

export async function rejectSteamChange({ requestId, admin }, prisma = defaultPrisma) {
  const request = await prisma.steamLinkChangeRequest.findUnique({ where: { id: requestId } });
  if (!request || request.status !== "pending") return fail("Запрос уже обработан");
  await prisma.$transaction(async (tx) => {
    await tx.steamLinkChangeRequest.update({ where: { id: request.id }, data: { status: "rejected", decided_at: new Date() } });
    await audit(tx, {
      campaignId: request.campaign_id, actor: admin, action: "steam_change.reject", targetType: "SteamLinkChangeRequest",
      targetId: request.id, details: { new_url: request.new_url },
    });
  });
  return done("Запрос отклонён — подарок уйдёт на прежний профиль");
}

export async function resolveFlag({ flagId, admin }, prisma = defaultPrisma) {
  const flag = await prisma.campaignFlag.findUnique({ where: { id: flagId } });
  if (!flag || flag.status !== "open") return fail("Уже проверено");
  await prisma.campaignFlag.update({ where: { id: flag.id }, data: { status: "resolved" } });
  await audit(prisma, {
    campaignId: flag.campaign_id, actor: admin, action: "flag.resolve", targetType: "CampaignFlag", targetId: flag.id,
  });
  return done("Отмечено как проверенное");
}

/* ───────────────────────────── settings guard ───────────────────────────── */

const DATE_ORDER = [
  "play_starts_at", "play_ends_at", "lock_at", "choice_deadline_at", "repick_deadline_at", "sale_ends_at",
];

/** Why an campaign/outcome/tier edit must be refused, or null. Settings freeze at the start (FR-035). */
const LIMIT_FIELDS = [
  ["plays_per_day", "Вращений в день"],
  ["claims_per_user", "Подарков на игрока"],
  ["accounts_per_steam", "Аккаунтов на один Steam"],
];

export async function settingsEditBlocker({ campaignId, settings }, prisma = defaultPrisma, now = new Date()) {
  const campaign = campaignId ? await prisma.campaign.findUnique({ where: { id: campaignId } }) : null;
  if (campaign && now >= campaign.play_starts_at) return "Событие уже началось — шансы, пороги и даты менять нельзя";
  if (settings) {
    for (const [field, label] of LIMIT_FIELDS) {
      if (field in settings && !(Number.isInteger(Number(settings[field])) && Number(settings[field]) >= 1)) {
        return `«${label}» — целое число от 1`;
      }
    }
    for (let i = 1; i < DATE_ORDER.length; i++) {
      const prev = new Date(settings[DATE_ORDER[i - 1]]);
      const cur = new Date(settings[DATE_ORDER[i]]);
      const sameAllowed = DATE_ORDER[i] === "lock_at";
      if (!(cur > prev || (sameAllowed && +cur === +prev))) {
        return `Дата «${DATE_ORDER[i]}» должна быть позже «${DATE_ORDER[i - 1]}»`;
      }
    }
  }
  return null;
}

export function auditSettingsEdit({ campaignId, admin, resource, targetId, before, after }, prisma = defaultPrisma) {
  return audit(prisma, {
    campaignId, actor: admin, action: `${resource}.update`, targetType: resource, targetId, details: { before, after },
  });
}

/* ───────────────────────────── overview page ───────────────────────────── */

/** The numbers the admin acts on: what to gift, what is missing, what needs a decision. */
async function attentionItems(prisma, campaign, ranking, tierOf) {
  const claims = await prisma.campaignClaim.findMany({
    where: { campaign_id: campaign.id, status: { notIn: FINAL_STATUSES } },
    include: { tier: true, campaign: true, user: { select: { is_banned: true } } },
  });
  const points = new Map(ranking.map((r) => [r.userId, r.points]));
  const withGame = new Set(claims.filter((c) => c.steam_app_id).map((c) => c.user_id));
  let toGift = 0, toGiftCents = 0, overCap = 0, priceUnchecked = 0, profileChecks = 0;
  for (const c of claims) {
    if (c.user.is_banned) continue;
    const cap = await capCentsForClaim(prisma, c, points.get(c.user_id) ?? 0);
    if (c.status === "locked" && c.steam_app_id) { toGift++; toGiftCents += cap ?? 0; }
    if (c.steam_app_id && c.price_cents == null) priceUnchecked++;
    if (c.price_cents != null && cap != null && c.price_cents > cap) overCap++;
    if ((c.is_grand_prize || (cap ?? 0) >= 3000) && !c.profile_checked_at) profileChecks++;
  }
  const noGame = ranking.filter((r) => tierOf(r.points) && !withGame.has(r.userId)).length;
  return { toGift, toGiftEur: toGiftCents / 100, noGame, overCap, priceUnchecked, profileChecks };
}

export async function campaignOverview(prisma = defaultPrisma, now = new Date()) {
  const campaign = await prisma.campaign.findFirst({
    orderBy: { play_starts_at: "desc" },
    include: { tiers: { orderBy: { threshold: "asc" } }, outcomes: true },
  });
  if (!campaign) return { campaign: null };
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow" }).format(now);
  const [ranking, playsToday, jackpots, pendingSteam, openFlags, claimsByStatus] = await Promise.all([
    rankParticipants(prisma, campaign.id),
    prisma.campaignPlay.count({ where: { campaign_id: campaign.id, day: new Date(`${day}T00:00:00.000Z`) } }),
    prisma.campaignPlay.count({ where: { campaign_id: campaign.id, outcome: { is_jackpot: true } } }),
    prisma.steamLinkChangeRequest.count({ where: { campaign_id: campaign.id, status: "pending" } }),
    prisma.campaignFlag.count({ where: { campaign_id: campaign.id, status: "open" } }),
    prisma.campaignClaim.groupBy({ by: ["status"], where: { campaign_id: campaign.id }, _count: { _all: true } }),
  ]);
  const tierOf = (points) => [...campaign.tiers].reverse().find((t) => points >= t.threshold);
  const perTier = campaign.tiers.map((t) => ({
    capEur: t.cap_cents / 100,
    users: ranking.filter((r) => tierOf(r.points)?.id === t.id).length,
  }));
  const expectedCostCents = ranking.reduce((sum, r, i) => {
    const tier = tierOf(r.points);
    if (!tier) return sum;
    return sum + (i === 0 ? campaign.grand_prize_cap_cents : tier.cap_cents);
  }, 0);
  const attention = await attentionItems(prisma, campaign, ranking, tierOf);
  return {
    campaign: {
      slug: campaign.slug,
      phase: campaignPhase(campaign, now),
      playStartsAt: campaign.play_starts_at,
      lockAt: campaign.lock_at,
      choiceDeadlineAt: campaign.choice_deadline_at,
      saleEndsAt: campaign.sale_ends_at,
      lockedAt: campaign.locked_at,
      closedAt: campaign.closed_at,
    },
    attention,
    top5: ranking.slice(0, 5).map((r) => ({ username: r.username, points: r.points })),
    weightsTotal: campaign.outcomes.reduce((s, x) => s + x.weight, 0),
    players: ranking.length,
    playsToday,
    perTier,
    leader: ranking[0] ? { username: ranking[0].username, points: ranking[0].points } : null,
    expectedCostEur: expectedCostCents / 100,
    jackpots,
    pendingSteam,
    openFlags,
    claims: Object.fromEntries(claimsByStatus.map((c) => [c.status, c._count._all])),
  };
}
