import { Queue } from "bullmq";
import { redisConnection } from "./redis.js";

export const notificationCleanupQueue = new Queue("notification-cleanup", {
  connection: redisConnection,
  defaultJobOptions: { removeOnComplete: 100, removeOnFail: 50 },
});

export const dbBackupQueue = new Queue("db-backup", {
  connection: redisConnection,
  defaultJobOptions: { removeOnComplete: 20, removeOnFail: 20 },
});

export const originalDowngradeQueue = new Queue("original-downgrade", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: "exponential", delay: 30000 },
  },
});

export const imageVariantExpiryQueue = new Queue("image-variant-expiry", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: "exponential", delay: 30000 },
  },
});

export const videoExpiryQueue = new Queue("video-expiry", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: "exponential", delay: 30000 },
  },
});

export const mediaReclaimQueue = new Queue("media-reclaim", {
  connection: redisConnection,
  defaultJobOptions: {
    removeOnComplete: 100,
    removeOnFail: 50,
    attempts: 3,
    backoff: { type: "exponential", delay: 30000 },
  },
});

// Events platform (feature 014). An every-minute job: a failed run is simply caught up by
// the next tick, so no retries here — retrying would only duplicate a minute.
export const eventPhaseQueue = new Queue("event-phase", {
  connection: redisConnection,
  defaultJobOptions: { removeOnComplete: 100, removeOnFail: 100 },
});

