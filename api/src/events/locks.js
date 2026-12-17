/**
 * The only raw SQL in the API for events (plan, Complexity Tracking).
 *
 * Transaction-scoped advisory locks instead of SELECT … FOR UPDATE: joining creates the
 * participant row, and a row that does not exist yet cannot be row-locked (R2). Lock
 * order is always evfix → evp, so these can never deadlock with each other. One
 * participant per Steam account is a unique index, not a lock.
 */
import { EVENT_TIMEZONE } from "./time.js";

const lock = (tx, key) => tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;

/** Every `act` holds this shared, so award fixing (exclusive) waits for actions in flight at ends_at. */
export const lockEventFixShared = (tx, eventId) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`evfix:${eventId}`}, 0))`;

export const lockEventFix = (tx, eventId) => lock(tx, `evfix:${eventId}`);

export const lockParticipant = (tx, eventId, userId) => lock(tx, `evp:${eventId}:${userId}`);

/**
 * The database clock, read with clock_timestamp() — the real time of this statement, not
 * the transaction start that now() returns. Call it only after the locks are taken, or a
 * request that waited on a lock past ends_at would still be accepted (R3, FR-013).
 * @returns {Promise<{ dbNow: Date, periodKey: Date, nextPeriodStart: Date }>} periodKey is the Moscow day, as midnight UTC (a DATE)
 */
export async function dbClock(tx) {
  const timezone = EVENT_TIMEZONE;
  const [row] = await tx.$queryRaw`
    SELECT clock_timestamp() AS db_now,
           (clock_timestamp() AT TIME ZONE ${timezone})::date AS period_key,
           (((clock_timestamp() AT TIME ZONE ${timezone})::date + 1)::timestamp AT TIME ZONE ${timezone}) AS next_period_start`;
  return { dbNow: row.db_now, periodKey: row.period_key, nextPeriodStart: row.next_period_start };
}
