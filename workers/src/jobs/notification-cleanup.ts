import type { Worker } from "bullmq";
import { prisma } from "../db.js";
import { createJobWorker } from "../helpers/job-worker.js";
import { createLogger, startFlow } from "../logger.js";

const log = createLogger("notifications");

const TTL_DAYS = 14;

export function createNotificationCleanupWorker(): Worker {
  return createJobWorker(
    "notification-cleanup",
    async () => {
      const flow = startFlow(log, "notification_cleanup", { ttlDays: TTL_DAYS });
      const cutoff = new Date(Date.now() - TTL_DAYS * 24 * 60 * 60 * 1000);
      const { count } = await prisma.notification.deleteMany({
        where: { created_at: { lt: cutoff } },
      });
      flow.done({ deleted: count });
    }
  );
}
