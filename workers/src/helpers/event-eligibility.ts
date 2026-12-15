/**
 * Mirror of api/src/events/eligibility.js (R8): the worker shares only the database
 * contract with the API. Both are pinned to
 * specs/014-events-platform/contracts/eligibility-cases.json — change them together.
 */
import type { PrismaClient, Prisma } from "@prisma/client";

type Db = PrismaClient | Prisma.TransactionClient;

export interface Eligibility {
  registered_before?: string | null;
  min_shouts?: number | null;
}

export interface EligibilityInput {
  user: { created_at: Date | string; is_banned: number };
  shoutCount?: number;
}

export function evaluateEligibility(eligibility: Eligibility, { user, shoutCount = 0 }: EligibilityInput): { eligible: boolean; reasons: string[] } {
  const reasons: string[] = [];
  if (user.is_banned) reasons.push("banned");
  if (eligibility.registered_before != null && new Date(user.created_at).getTime() >= new Date(eligibility.registered_before).getTime()) {
    reasons.push("registered_too_late");
  }
  if (eligibility.min_shouts != null && shoutCount < eligibility.min_shouts) {
    reasons.push("not_enough_shouts");
  }
  return { eligible: reasons.length === 0, reasons };
}

export const countShouts = (shouts: { is_deleted: number }[]): number => shouts.filter((s) => s.is_deleted === 0).length;

export async function countQualifyingShouts(db: Db, userId: string, eligibility: Eligibility): Promise<number> {
  if (eligibility.min_shouts == null) return 0;
  return db.shout.count({ where: { user_id: userId, is_deleted: 0 }, take: eligibility.min_shouts });
}
