/**
 * Structured logging, the workers' copy of api/src/logger.js: one JSON object per line on
 * stdout, two levels. `info`: something happened. `error`: something is broken and someone
 * should look. Lines written while a job runs carry its `job` and `jobId`.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import pino, { type Logger } from "pino";

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
// Prisma's validation errors print the query's arguments, values included, as a `{…}` block.
const QUERY_ARGUMENTS = /\n\n\{\n[\s\S]*\n\}\n\n/;
const scrub = (text: unknown) => String(text).replace(QUERY_ARGUMENTS, "\n\n").replace(EMAIL, "[email]");

/** Named fields only, so that whatever a library hangs on its errors is never shipped. */
export function serializeError(err: unknown) {
  if (!(err instanceof Error)) return { message: scrub(err) };
  const { code } = err as { code?: unknown };
  return {
    type: err.name,
    message: scrub(err.message),
    ...(code !== undefined ? { code } : {}),
    ...(err.cause ? { cause: scrub(err.cause instanceof Error ? err.cause.message : err.cause) } : {}),
    stack: scrub(err.stack ?? ""),
  };
}

type Fields = Record<string, unknown>;

export interface JobContext {
  job: string;
  jobId?: string;
  flow?: Flow;
}

const jobs = new AsyncLocalStorage<JobContext>();

/** Run `fn` so that everything it logs, however deep, is tied to this job. */
export const runWithJob = <T>(context: JobContext, fn: () => T): T => jobs.run(context, fn);

function jobFields(): Fields {
  const context = jobs.getStore();
  return context ? { job: context.job, jobId: context.jobId } : {};
}

const root = pino(
  {
    enabled: process.env.NODE_ENV !== "test",
    base: { service: "worker" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (level) => ({ level }) },
    serializers: { err: serializeError },
    mixin: jobFields,
  },
  process.stdout
);

export const createLogger = (module: string): Logger => root.child({ module });

export interface Flow {
  step(name: string, more?: Fields): void;
  done(more?: Fields): void;
  fail(err: unknown): void;
  readonly open: boolean;
}

/**
 * Breadcrumbs for a multi-step process: `started`, its steps, then `done` or `failed`. Fields
 * given at any point stay on every later line. A job that throws fails its unfinished flow by
 * itself (`failCurrentFlow`), so only code that swallows an error calls `fail`.
 */
export function startFlow(log: Logger, name: string, fields: Fields = {}): Flow {
  const startedAt = performance.now();
  const known: Fields = { ...fields };
  let last = "";
  let open = true;

  const write = (level: "info" | "error", step: string, extra?: Fields) =>
    log[level]({ flow: name, step, ...known, ...extra, ms: Math.round(performance.now() - startedAt) }, `${name} ${step}`);

  const flow: Flow = {
    step(step, more = {}) {
      Object.assign(known, more);
      last = step;
      write("info", step);
    },
    done(more) {
      open = false;
      flow.step("done", more);
    },
    fail(err) {
      open = false;
      write("error", "failed", { after: last, err });
    },
    get open() {
      return open;
    },
  };

  const context = jobs.getStore();
  if (context) context.flow = flow;
  flow.step("started");
  return flow;
}

/** Fail the job's unfinished flow, if there is one. Returns whether it logged the error. */
export function failCurrentFlow(err: unknown): boolean {
  const flow = jobs.getStore()?.flow;
  if (!flow?.open) return false;
  flow.fail(err);
  return true;
}
