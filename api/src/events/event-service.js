/**
 * Reading events: the cached load by slug and the page state (contracts/events-api.md).
 * Caches hold nothing that decides a prize (R15): writes re-check the phase against the
 * database clock. The cached `open_awards` count only decides whether an ended event is
 * still shown read-only («Выдача призов») or hidden.
 */
import { prisma } from "../db.js";
import { getPhase } from "./gate.js";
import { getMechanic } from "./mechanics/index.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { OPEN_STATUSES } from "./award-transitions.js";
import { awardDto } from "./rewards.js";
import { meDto } from "./participation-service.js";
import { eventSlugSchema } from "../helpers/validation.js";

const EVENT_TTL_MS = 30_000;
const bySlug = new Map();

export const countOpenAwards = (db, eventId) => db.eventAward.count({ where: { event_id: eventId, status: { in: OPEN_STATUSES } } });

/** Only existing events are cached, so the cache is bounded by the events table, not by what clients request. */
export async function getEventBySlug(slug) {
  if (!eventSlugSchema.safeParse(slug).success) return null;
  const hit = bySlug.get(slug);
  if (hit && Date.now() - hit.at < EVENT_TTL_MS) return hit.event;
  const row = await prisma.event.findUnique({ where: { slug } });
  if (!row) {
    bySlug.delete(slug);
    return null;
  }
  const event = { ...row, open_awards: await countOpenAwards(prisma, row.id) };
  bySlug.set(slug, { event, at: Date.now() });
  return event;
}

/** Called by every admin save and award status change. Clearing everything is fine at tens of events. */
export function clearEventCache() {
  bySlug.clear();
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
    view: getMechanic(event.mechanic).publicView(event),
  };
}

/** The full GET /events/:slug shape for one logged-in user. */
export async function buildPageState(event, userId, now = new Date()) {
  const phase = getPhase(event, now);
  const participant = await prisma.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: userId } } });
  const { ctx, result } = await checkEligibility(prisma, userId, event.eligibility);
  const awards = participant
    ? await prisma.eventAward.findMany({ where: { event_id: event.id, user_id: userId }, orderBy: { created_at: "asc" } })
    : [];
  return {
    event: eventDto(event, phase),
    eligibility: { eligible: result.eligible, reasons: reasonTexts(result.reasons) },
    me: participant ? meDto(participant) : null,
    awards: awards.map((a) => awardDto(a, phase)),
    game: await getMechanic(event.mechanic).pageState(event, participant, ctx?.user),
    server_now: now.toISOString(),
  };
}
