/**
 * event-phase (every minute, contracts/admin-and-jobs.md): fix the awards once the active
 * phase has ended (ends_at). That is its only step: no job changes an award after creating
 * it (FR-038), so what is left after «Выбрать игру до» waits for the admin. Guarded by
 * awards_fixed_at, so a second run, or a missed minute caught up later, changes nothing
 * (FR-039). The API never depends on this having run: its phase checks use the dates.
 */
import type { Worker } from "bullmq";
import type { Prisma, PrismaClient } from "@prisma/client";
import { prisma as defaultPrisma } from "../db.js";
import { createJobWorker } from "../helpers/job-worker.js";
import { createLogger, startFlow } from "../logger.js";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";
import { lockEventFix, dbNow } from "../helpers/event-locks.js";
import { computeAwards as pointsAwards } from "../mechanics/points.js";

const log = createLogger("events");

const TX = { timeout: 60_000, maxWait: 30_000 };

type Mechanic = (tx: Prisma.TransactionClient, event: { id: string; game_config: Prisma.JsonValue }) => Promise<{ user_id: string; reward: unknown }[]>;

/** event_mechanic → its award calculation (TS copies of the API mechanics' computeAwards). */
const MECHANICS: Record<string, Mechanic> = { points: pointsAwards };

/** Fix one event's awards. Returns the number created, or null when skipped. */
export async function fixAwards(prisma: PrismaClient, eventId: string, onComputed?: (awards: number) => void): Promise<number | null> {
  return prisma.$transaction(async (tx) => {
    // Exclusive: every play holds this lock shared, so fixing waits for plays in flight at ends_at.
    await lockEventFix(tx, eventId);
    const event = await tx.event.findUnique({ where: { id: eventId } });
    if (!event || event.awards_fixed_at || !event.starts_at || !event.ends_at) return null;
    const now = await dbNow(tx);
    if (now < event.ends_at) return null;

    const computeAwards = MECHANICS[event.mechanic];
    if (!computeAwards) throw new Error(`[event-phase] No award calculation for mechanic ${event.mechanic}`);
    const awards = await computeAwards(tx, event);
    onComputed?.(awards.length);
    for (const { user_id, reward } of awards) {
      const award = await tx.eventAward.create({
        data: { event_id: eventId, user_id, reward: reward as Prisma.InputJsonValue, status: "pending_choice" },
      });
      // Same payload shape as the API's notificationPayloadSchemas.event_award_pending.
      await tx.notification.create({
        data: { user_id, actor_id: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: award.id } },
      });
    }
    await tx.event.update({ where: { id: eventId }, data: { awards_fixed_at: now } });
    return awards.length;
  }, TX);
}

export async function runEventPhase(prisma: PrismaClient, now: Date = new Date()) {
  const toFix = await prisma.event.findMany({ where: { starts_at: { not: null }, awards_fixed_at: null, ends_at: { lte: now } }, select: { id: true } });
  const result = { fixed: 0, failed: 0 };
  // One event that fails must not hold back the others; it is retried next minute.
  for (const { id } of toFix) {
    const flow = startFlow(log, "event_phase", { eventId: id });
    try {
      const n = await fixAwards(prisma, id, (awards) => flow.step("awards_computed", { awards }));
      if (n != null) result.fixed++;
      flow.done({ fixed: n != null });
    } catch (err) {
      result.failed++;
      flow.fail(err);
    }
  }
  return result;
}

export function createEventPhaseWorker(): Worker {
  return createJobWorker("event-phase", () => runEventPhase(defaultPrisma));
}
