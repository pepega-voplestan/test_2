import "dotenv/config";
import express from "express";
import { createBullBoard } from "@bull-board/api";
import { BullMQAdapter } from "@bull-board/api/bullMQAdapter";
import { ExpressAdapter } from "@bull-board/express";
import {
  notificationCleanupQueue,
  dbBackupQueue,
  originalDowngradeQueue,
  mediaReclaimQueue,
  imageVariantExpiryQueue,
  videoExpiryQueue,
  eventPhaseQueue,
} from "./queues.js";
import { registerScheduledJobs } from "./scheduler.js";
import { createNotificationCleanupWorker } from "./jobs/notification-cleanup.js";
import { createDbBackupWorker } from "./jobs/db-backup.js";
import { createOriginalDowngradeWorker } from "./jobs/original-downgrade.js";
import { createMediaReclaimWorker } from "./jobs/media-reclaim.js";
import { createImageVariantExpiryWorker } from "./jobs/image-variant-expiry.js";
import { createVideoExpiryWorker } from "./jobs/video-expiry.js";
import { createEventPhaseWorker } from "./jobs/event-phase.js";
import { prisma } from "./db.js";
import { createLogger } from "./logger.js";

const log = createLogger("server");

const PORT = Number(process.env.WORKERS_PORT ?? 3001);
const BASE_PATH = process.env.BULL_BOARD_BASE_PATH ?? "/workers";

async function main() {
  // Start job workers
  const workers = [
    createNotificationCleanupWorker(),
    createDbBackupWorker(),
    createOriginalDowngradeWorker(),
    createMediaReclaimWorker(),
    createImageVariantExpiryWorker(),
    createVideoExpiryWorker(),
    createEventPhaseWorker(),
  ];

  // Register repeatable schedules (upsert — safe to run on every startup)
  await registerScheduledJobs();

  // Bull Board dashboard
  const serverAdapter = new ExpressAdapter();
  serverAdapter.setBasePath(BASE_PATH);

  createBullBoard({
    queues: [
      new BullMQAdapter(notificationCleanupQueue),
      new BullMQAdapter(dbBackupQueue),
      new BullMQAdapter(originalDowngradeQueue),
      new BullMQAdapter(mediaReclaimQueue),
      new BullMQAdapter(imageVariantExpiryQueue),
      new BullMQAdapter(videoExpiryQueue),
      new BullMQAdapter(eventPhaseQueue),
    ],
    serverAdapter,
  });

  const app = express();
  app.use(BASE_PATH, serverAdapter.getRouter());

  app.listen(PORT, () => {
    log.info({ port: PORT, workers: workers.length, env: process.env.NODE_ENV }, "listening");
  });

  // Graceful shutdown
  async function shutdown() {
    log.info("shutting down");
    await Promise.all(workers.map((w) => w.close()));
    await prisma.$disconnect();
    process.exit(0);
  }

  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

main().catch((err) => {
  log.error({ err }, "startup failed");
  process.exit(1);
});
