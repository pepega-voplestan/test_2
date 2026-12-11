/**
 * Runs `fn` in a transaction that first takes a Postgres advisory lock on each key. Requests
 * for the same key queue up; different keys never wait on each other. This is what keeps a
 * "count, then insert if under the limit" check correct under parallel requests, now that
 * the per-event limits live in campaign settings instead of unique indexes.
 *
 * Raw SQL because Prisma has no advisory locks. The lock is released when the transaction ends.
 */
export function withCampaignLocks(prisma, keys, fn) {
  // Sorted, so two requests needing the same keys always take them in the same order (no deadlock).
  const ordered = [...new Set(keys)].sort();
  return prisma.$transaction(async (tx) => {
    for (const key of ordered) {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`;
    }
    return fn(tx);
  });
}

export const playerLock = (campaignId, userId) => `campaign:${campaignId}:user:${userId}`;
export const steamLock = (campaignId, steamKey) => `campaign:${campaignId}:steam:${steamKey}`;
