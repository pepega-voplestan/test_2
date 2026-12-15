/**
 * Event eligibility (FR-015, FR-016). Mirrored by workers/src/helpers/event-eligibility.ts;
 * both are pinned to specs/014-events-platform/contracts/eligibility-cases.json (R8).
 * A condition whose value is null is "on but not set yet": such an event cannot get a
 * start date, so it is skipped here.
 */

export const REASON_TEXT = {
  banned: "Ваш аккаунт заблокирован",
  registered_too_late: "Аккаунт зарегистрирован слишком поздно для этого события",
  not_enough_shouts: "Недостаточно воплей для участия",
};

/**
 * @param {object} eligibility - the event's eligibility jsonb
 * @param {{ user: { created_at, is_banned }, shoutCount: number }} ctx
 * @returns {{ eligible: boolean, reasons: string[] }}
 */
export function evaluateEligibility(eligibility, { user, shoutCount = 0 }) {
  const reasons = [];
  if (user.is_banned) reasons.push("banned");
  if (eligibility.registered_before != null && new Date(user.created_at).getTime() >= new Date(eligibility.registered_before).getTime()) {
    reasons.push("registered_too_late");
  }
  if (eligibility.min_shouts != null && shoutCount < eligibility.min_shouts) {
    reasons.push("not_enough_shouts");
  }
  return { eligible: reasons.length === 0, reasons };
}

export const reasonTexts = (reasons) => reasons.map((code) => REASON_TEXT[code] ?? code);

/** Pure counting rule, shared by the DB query below and the case-table test. */
export const countShouts = (shouts) => shouts.filter((s) => s.is_deleted === 0).length;

/** Non-deleted shouts. Counts only up to what the condition needs. */
export async function countQualifyingShouts(db, userId, eligibility) {
  if (eligibility.min_shouts == null) return 0;
  return db.shout.count({ where: { user_id: userId, is_deleted: 0 }, take: eligibility.min_shouts });
}

/** Load what evaluateEligibility needs for one user. */
export async function loadEligibilityContext(db, userId, eligibility) {
  const user = await db.user.findUnique({ where: { id: userId }, select: { id: true, created_at: true, is_banned: true } });
  if (!user) return null;
  return { user, shoutCount: await countQualifyingShouts(db, userId, eligibility) };
}

/** Load and evaluate in one call. */
export async function checkEligibility(db, userId, eligibility) {
  const ctx = await loadEligibilityContext(db, userId, eligibility);
  return { ctx, result: evaluateEligibility(eligibility, ctx) };
}
