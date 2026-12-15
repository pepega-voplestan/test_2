/**
 * Reading events: cached loads, the top list, places and the page state (contracts/events-api.md).
 * Caches hold nothing that decides a prize (R15): the phase is always recomputed, and
 * writes re-check it against the database clock.
 */
import { prisma } from "../db.js";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";
import { getPhase } from "./gate.js";
import { getMechanic } from "./mechanics/index.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { canChoose } from "./award-transitions.js";
import { dbClock } from "./locks.js";

const EVENT_TTL_MS = 30_000;
const TOP_TTL_MS = 15_000;

const bySlug = new Map();
const topCache = new Map();

const fresh = (entry, ttl) => entry && Date.now() - entry.at < ttl;

export async function getEventBySlug(slug) {
  if (typeof slug !== "string") return null;
  const hit = bySlug.get(slug);
  if (fresh(hit, EVENT_TTL_MS)) return hit.event;
  const event = await prisma.event.findUnique({
    where: { slug },
    include: { prizes: { where: { retired_at: null }, orderBy: { created_at: "asc" } } },
  });
  bySlug.set(slug, { event, at: Date.now() });
  return event;
}

/** Called by every admin save. Clearing everything is fine at tens of events. */
export function clearEventCache() {
  bySlug.clear();
  topCache.clear();
}

export function clearTopCache(eventId) {
  topCache.delete(eventId);
}

/** Who counts for ranking (data model, "Ranking order"). */
const countingWhere = (eventId) => ({
  event_id: eventId,
  user_id: { not: SYSTEM_USER_ID },
  user: { is_banned: 0 },
});

export async function getTopList(eventId, size) {
  if (size <= 0) return [];
  const hit = topCache.get(eventId);
  if (fresh(hit, TOP_TTL_MS) && hit.size >= size) return hit.rows.slice(0, size);
  const participants = await prisma.eventParticipant.findMany({
    where: countingWhere(eventId),
    orderBy: [{ points: "desc" }, { reached_points_at: { sort: "asc", nulls: "last" } }, { joined_at: "asc" }],
    take: size,
    select: { points: true, user: { select: { username: true } } },
  });
  const rows = participants.map((p, i) => ({ place: i + 1, username: p.user.username, points: p.points }));
  topCache.set(eventId, { rows, size, at: Date.now() });
  return rows;
}

/** 1-based place among participants who count, or null when this one does not count. */
export async function getPlace(eventId, participant, user) {
  if (user?.is_banned) return null;
  const ahead = [{ points: { gt: participant.points } }];
  if (participant.reached_points_at) {
    ahead.push({ points: participant.points, reached_points_at: { lt: participant.reached_points_at } });
  }
  const count = await prisma.eventParticipant.count({ where: { ...countingWhere(eventId), OR: ahead } });
  return count + 1;
}

export function awardDto(award, phase) {
  return {
    id: award.id,
    status: award.status,
    prize_title: award.prize.title,
    cap_minor: award.prize.price_cap_minor,
    currency: award.prize.currency,
    is_top_place: award.prize.award_rule?.type === "top",
    choice: award.choice ?? null,
    reason: award.reason ?? null,
    forfeit_reason: award.forfeit_reason ?? null,
    delivered_at: award.delivered_at ? award.delivered_at.toISOString() : null,
    can_choose: canChoose(award.status, phase),
  };
}

export async function computeMe(event, participant, user) {
  const mechanic = getMechanic(event.mechanic);
  const { periodKey, nextPeriodStart } = await dbClock(prisma);
  const usedToday = await prisma.eventAction.count({ where: { event_id: event.id, user_id: participant.user_id, period_key: periodKey } });
  const actionsLeft = Math.max(0, event.game_config.allowance.per_period - usedToday);
  const next = mechanic.nextMilestone(participant.points, event.prizes);
  return {
    steam_url: participant.kind_data?.steam?.url ?? null,
    points: participant.points,
    place: await getPlace(event.id, participant, user),
    next_milestone: next ? { threshold: next.threshold, remaining: next.remaining } : null,
    actions_left: actionsLeft,
    next_action_at: actionsLeft === 0 ? nextPeriodStart.toISOString() : null,
  };
}

function eventDto(event, phase) {
  const iso = (d) => (d ? d.toISOString() : null);
  return {
    slug: event.slug,
    title: event.title,
    description: event.description,
    mechanic: event.mechanic,
    frontend: event.frontend ?? null,
    phase,
    dates: { starts_at: iso(event.starts_at), ends_at: iso(event.ends_at), claim_ends_at: iso(event.claim_ends_at) },
    view: getMechanic(event.mechanic).publicView(event, event.prizes),
  };
}

/** The full GET /events/:slug shape for one logged-in user. */
export async function buildPageState(event, userId, now = new Date()) {
  const phase = getPhase(event, now);
  const participant = await prisma.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: userId } } });
  const { ctx, result } = await checkEligibility(prisma, userId, event.eligibility);

  let me = null;
  let awards = [];
  if (participant) {
    me = await computeMe(event, participant, ctx.user);
    const rows = await prisma.eventAward.findMany({
      where: { event_id: event.id, user_id: userId },
      include: { prize: true },
      orderBy: { created_at: "asc" },
    });
    awards = rows.map((a) => awardDto(a, phase));
  }

  return {
    event: eventDto(event, phase),
    eligibility: { eligible: result.eligible, reasons: reasonTexts(result.reasons) },
    me,
    top: await getTopList(event.id, event.top_list_size),
    awards,
    gifting_profile_url: event.gifting_profile_url ?? null,
    server_now: now.toISOString(),
  };
}
