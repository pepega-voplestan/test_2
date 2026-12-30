import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { EventEmitter } from "node:events";

// BullMQ's Worker without Redis: runs a job the way the real one does, then reports a failure through `failed`.
vi.mock("bullmq", () => ({
  Worker: class extends EventEmitter {
    constructor(public name: string, private processor: (job: unknown) => Promise<unknown>) {
      super();
    }
    async run(job: unknown) {
      try {
        await this.processor(job);
      } catch (err) {
        this.emit("failed", job, err);
      }
    }
  },
}));

type Line = Record<string, unknown> & { err?: { message: string; stack: string } };

describe("job logging", () => {
  const savedEnv = process.env.NODE_ENV;
  let logger: typeof import("../src/logger.js");
  let createJobWorker: typeof import("../src/helpers/job-worker.js").createJobWorker;
  let lines: Line[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = "production";
    vi.resetModules();
    logger = await import("../src/logger.js");
    ({ createJobWorker } = await import("../src/helpers/job-worker.js"));
    vi.spyOn(process.stdout, "write").mockImplementation((chunk) => {
      lines.push(...String(chunk).split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l)));
      return true;
    });
  });
  afterEach(() => { lines = []; });
  afterAll(() => {
    vi.restoreAllMocks();
    process.env.NODE_ENV = savedEnv;
  });

  const run = (processor: () => Promise<unknown>) => {
    const worker = createJobWorker("db-backup", processor);
    return (worker as unknown as { run(job: unknown): Promise<void> }).run({ id: "42", attemptsMade: 1 });
  };

  it("ties a job's lines together and fails its unfinished flow once", async () => {
    await run(async () => {
      const flow = logger.startFlow(logger.createLogger("backup"), "db_backup");
      await Promise.resolve();
      flow.step("dump_written", { bytes: 5 });
      throw new Error("disk full");
    });
    expect(lines.map((l) => l.step)).toEqual(["started", "dump_written", "failed"]);
    expect(lines.every((l) => l.service === "worker" && l.job === "db-backup" && l.jobId === "42")).toBe(true);
    expect(lines[2]).toMatchObject({ level: "error", after: "dump_written", bytes: 5, err: { message: "disk full" } });
    expect(lines[2].err!.stack).toContain("logger.test.ts");
  });

  it("logs a failure outside any flow, once", async () => {
    await run(async () => { throw new Error("no url"); });
    expect(lines).toEqual([expect.objectContaining({ level: "error", msg: "job failed", jobId: "42", attempt: 1 })]);
  });
});
