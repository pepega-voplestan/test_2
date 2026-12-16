/**
 * The shell's transaction for a mechanic's player writes (contracts/mechanic-interface.md).
 * It keeps the hard stop, the lock order and eligibility in one place, so a mechanic's
 * endpoint cannot get them wrong. Order matters (R2–R4): locks → database clock →
 * idempotent replay → phase → participant → eligibility. The replay comes before the
 * phase check so a retry after ends_at still gets its stored result instead of 410.
 */
import { prisma } from "../db.js";
import { requirePhase } from "./phase.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { dbClock, lockEventFixShared, lockParticipant } from "./locks.js";
import { EventError } from "./errors.js";

const TX_OPTIONS = { timeout: 15_000, maxWait: 10_000 };

/**
 * @param {(tx, clock) => Promise<any>} options.replay - the mechanic's idempotency lookup; a non-null result is returned as is
 * @param {(tx, ctx: { participant, dbNow, periodKey, nextPeriodStart }) => Promise<any>} fn
 * @returns {Promise<{ replayed: boolean, value: any }>}
 */
export function withPlayTx(event, userId, { replay }, fn) {
  return prisma.$transaction(async (tx) => {
    await lockEventFixShared(tx, event.id);
    await lockParticipant(tx, event.id, userId);
    const clock = await dbClock(tx);

    const previous = await replay(tx, clock);
    if (previous != null) return { replayed: true, value: previous };

    await requirePhase(tx, event, clock.dbNow, ["active"]);
    const participant = await tx.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: userId } } });
    if (!participant) throw new EventError(403, "Сначала укажите профиль Steam");
    const { result } = await checkEligibility(tx, userId, event.eligibility);
    if (!result.eligible) throw new EventError(403, "Вы не можете участвовать в этом событии", { reasons: reasonTexts(result.reasons) });

    return { replayed: false, value: await fn(tx, { participant, ...clock }) };
  }, TX_OPTIONS);
}
