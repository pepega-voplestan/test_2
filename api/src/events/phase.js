/**
 * Event phases from the dates (data model, phase table). No imports beyond errors: the
 * mechanics' play path needs this without loading the registry (no import cycle).
 */
import { EventError } from "./errors.js";

/** Phases a logged-in user can see. `draft` and `hidden` answer 404. */
export const VISIBLE_PHASES = ["active", "claiming", "delivering"];

const ms = (value) => (value ? new Date(value).getTime() : null);

/**
 * The only place that decides an event's phase (data model, phase table). There is no
 * status: a row whose start is empty or still ahead is a draft, and time does the rest.
 * Ranges are half-open [start, end).
 */
export function getPhase(event, now) {
  const t = now.getTime();
  const startsAt = ms(event.starts_at);
  if (startsAt == null || t < startsAt) return "draft";
  const endsAt = ms(event.ends_at);
  if (endsAt == null || t < endsAt) return "active";
  const claimEndsAt = ms(event.claim_ends_at);
  if (claimEndsAt == null || t < claimEndsAt) return "claiming";
  // After «Выбрать игру до» the page stays read-only until every award is final. Unfixed
  // awards count as open, so a late worker never hides the event and brings it back.
  if (!event.awards_fixed_at || (event.open_awards ?? 0) > 0) return "delivering";
  return "hidden";
}

export const isVisiblePhase = (phase) => VISIBLE_PHASES.includes(phase);

export function phaseRefusal(phase) {
  switch (phase) {
    case "draft":
      return "Событие ещё не началось";
    case "active":
      return "Событие ещё идёт";
    case "claiming":
      return "Событие уже закончилось";
    case "delivering":
      return "Выбор игры закрыт";
    default:
      return "Событие недоступно";
  }
}

const PHASE_FIELDS = { starts_at: true, ends_at: true, claim_ends_at: true, awards_fixed_at: true };

/**
 * Phase check inside a write transaction: the dates are re-read from the row, never taken
 * from the 30 s cache, so a date change (e.g. stopping early) applies at once.
 */
export async function requirePhase(tx, event, now, phases) {
  const fresh = await tx.event.findUnique({ where: { id: event.id }, select: PHASE_FIELDS });
  const phase = getPhase(fresh, now);
  if (!phases.includes(phase)) throw new EventError(410, phaseRefusal(phase), { phase });
  return phase;
}
