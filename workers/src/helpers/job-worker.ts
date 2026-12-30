import { Worker, type Job } from "bullmq";
import { redisConnection } from "../redis.js";
import { createLogger, failCurrentFlow, runWithJob, type JobContext } from "../logger.js";

const log = createLogger("jobs");

/** Every job runs through here, which ties its log lines together and logs its failure, once. */
export function createJobWorker(name: string, processor: (job: Job) => Promise<unknown>): Worker {
  const contexts = new WeakMap<Job, JobContext>();

  const worker = new Worker(
    name,
    (job) => {
      const context: JobContext = { job: name, jobId: job.id };
      contexts.set(job, context);
      return runWithJob(context, () => processor(job));
    },
    { connection: redisConnection }
  );

  // Also fires for a stalled job, which never threw in this process and so has no context.
  worker.on("failed", (job, err) => {
    const context = (job && contexts.get(job)) ?? { job: name, jobId: job?.id };
    runWithJob(context, () => {
      if (!failCurrentFlow(err)) log.error({ err, attempt: job?.attemptsMade }, "job failed");
    });
  });
  worker.on("error", (err) => log.error({ err, job: name }, "worker error"));
  return worker;
}
