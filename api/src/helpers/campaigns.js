import { randomInt } from "crypto";

const MOSCOW_DATE = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Europe/Moscow",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

const DAY_MS = 864e5;
const VISIBILITY_MS = 14 * DAY_MS;
const LEADERBOARD_TTL_MS = 30_000;
const LEADERBOARD_SIZE = 10;

export const SUPPORTED_MECHANICS = ["wheel"];

/** Moscow calendar date (YYYY-MM-DD). The play "day" is always Moscow time, never the client's. */
export function moscowDay(date = new Date()) {
  return MOSCOW_DATE.format(date);
}

/** Value for a Prisma `@db.Date` column holding a Moscow calendar date. */
export function dayToDate(day) {
  return new Date(`${day}T00:00:00.000Z`);
}

/** Next Moscow midnight after `now` (Moscow is a fixed UTC+3). */
export function nextMoscowMidnight(now = new Date()) {
  return new Date(dayToDate(moscowDay(now)).getTime() + DAY_MS - 3 * 3600_000);
}

export function campaignPhase(campaign, now = new Date()) {
  if (now < campaign.play_starts_at) return "before";
  if (now < campaign.play_ends_at) return "playing";
  if (now < campaign.sale_ends_at) return "locked";
  return "closed";
}

const WITH_SETUP = {
  outcomes: { orderBy: { position: "asc" } },
  tiers: { orderBy: { threshold: "asc" } },
};

/**
 * The campaign the site shows: upcoming within 14 days, running, or closed less than 14 days ago
 * (read-only then). Latest start wins if several qualify.
 */
export async function getActiveCampaign(prisma, now = new Date()) {
  return prisma.campaign.findFirst({
    where: {
      play_starts_at: { lte: new Date(now.getTime() + VISIBILITY_MS) },
      sale_ends_at: { gte: new Date(now.getTime() - VISIBILITY_MS) },
    },
    orderBy: { play_starts_at: "desc" },
    include: WITH_SETUP,
  });
}

export async function getCampaignBySlug(prisma, slug) {
  return prisma.campaign.findUnique({ where: { slug }, include: WITH_SETUP });
}

/** Outcome hit by draw `n` in [0, total weight). Weights are integers so the odds are exact. */
export function outcomeAt(outcomes, n) {
  let cumulative = 0;
  for (const outcome of outcomes) {
    cumulative += outcome.weight;
    if (n < cumulative) return outcome;
  }
  throw new RangeError(`Draw ${n} is outside the total weight ${cumulative}`);
}

export function totalWeight(outcomes) {
  return outcomes.reduce((sum, o) => sum + o.weight, 0);
}

export function pickOutcome(outcomes) {
  return outcomeAt(outcomes, randomInt(0, totalWeight(outcomes)));
}

/** Weight in tenths of a percent → percent with one decimal (291 → 29.1). */
export function chancePercent(outcome, outcomes) {
  return Math.round((outcome.weight / totalWeight(outcomes)) * 1000) / 10;
}

/** Highest tier whose threshold the points meet, or null. `tiers` sorted ascending. */
export function currentTier(points, tiers) {
  let reached = null;
  for (const tier of tiers) if (points >= tier.threshold) reached = tier;
  return reached;
}

export function nextTier(points, tiers) {
  return tiers.find((tier) => points < tier.threshold) ?? null;
}

/** Map userId → { points, lastPlayAt }. */
export async function pointsByUser(prisma, campaignId, userIds) {
  const rows = await prisma.campaignPlay.groupBy({
    by: ["user_id"],
    where: { campaign_id: campaignId, ...(userIds ? { user_id: { in: userIds } } : {}) },
    _sum: { points: true },
    _max: { created_at: true },
  });
  return new Map(rows.map((r) => [r.user_id, { points: r._sum.points ?? 0, lastPlayAt: r._max.created_at }]));
}

export async function pointsFor(prisma, campaignId, userId) {
  return (await pointsByUser(prisma, campaignId, [userId])).get(userId)?.points ?? 0;
}

/**
 * Non-banned participants by points desc. A tie goes to whoever reached that total first,
 * which is the time of their latest play (totals only change when they play).
 */
export async function rankParticipants(prisma, campaignId) {
  const totals = await pointsByUser(prisma, campaignId);
  if (totals.size === 0) return [];
  const users = await prisma.user.findMany({
    where: { id: { in: [...totals.keys()] }, is_banned: 0 },
    select: { id: true, username: true },
  });
  return users
    .map((u) => ({ userId: u.id, username: u.username, ...totals.get(u.id) }))
    .sort((a, b) => b.points - a.points || a.lastPlayAt - b.lastPlayAt);
}

const leaderboardCache = new Map();

export async function getLeaderboard(prisma, campaignId, now = Date.now()) {
  const cached = leaderboardCache.get(campaignId);
  if (cached && now - cached.at < LEADERBOARD_TTL_MS) return cached.rows;
  const rows = (await rankParticipants(prisma, campaignId)).slice(0, LEADERBOARD_SIZE).map((r, i) => ({
    rank: i + 1,
    username: r.username,
    points: r.points,
  }));
  leaderboardCache.set(campaignId, { at: now, rows });
  return rows;
}

export function clearLeaderboardCache() {
  leaderboardCache.clear();
}
