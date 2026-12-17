/**
 * Front-end name → the mechanic it draws. An event's `frontend` must be a key here whose
 * mechanic is the event's own. The web registry (web/events/frontends.ts) must list the
 * same names with the same mechanics; a test reads this file to keep them in sync, so
 * keep it a plain object literal.
 */
export const FRONTENDS = { "winter-wheel": "points" };

/** A Russian refusal when `frontend` is not one of `mechanic`'s front ends, else null. */
export function frontendMismatch(frontend, mechanic) {
  if (frontend == null) return null;
  if (!(frontend in FRONTENDS)) return "Неизвестное оформление события";
  return FRONTENDS[frontend] === mechanic ? null : "Это оформление относится к другой механике";
}
