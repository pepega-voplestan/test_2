/**
 * The worker's only raw SQL for events. Same key format as api/src/events/locks.js:
 * every API `act` holds `evfix:<event>` shared, so taking it exclusive here waits for
 * actions still in flight at ends_at.
 */
import type { Prisma } from "@prisma/client";

export const lockEventFix = (tx: Prisma.TransactionClient, eventId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`evfix:${eventId}`}, 0))`;

/** The database clock: the hard stop is decided by it, never by this host's clock. */
export async function dbNow(tx: Prisma.TransactionClient): Promise<Date> {
  const [row] = await tx.$queryRaw<{ now: Date }[]>`SELECT clock_timestamp() AS now`;
  return row.now;
}
