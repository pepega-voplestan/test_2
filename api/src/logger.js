/**
 * Structured logging: one JSON object per line on stdout. Two levels only: `info` (something
 * happened, refusals included) and `error` (something is broken and someone should look).
 * Lines written while a request is handled carry its `reqId` and `userId`.
 * Never log emails, codes, passwords, typed logins, post text or search text.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import pino from "pino";

const EMAIL = /[\w.+-]+@[\w-]+(\.[\w-]+)+/g;
// Prisma's validation errors print the query's arguments, values included, as a `{…}` block.
const QUERY_ARGUMENTS = /\n\n\{\n[\s\S]*\n\}\n\n/;
const scrub = (text) => String(text).replace(QUERY_ARGUMENTS, "\n\n").replace(EMAIL, "[email]");

/** Named fields only: body-parser errors carry the raw request body, and Prisma's the query metadata. */
export function serializeError(err) {
  if (!(err instanceof Error)) return { message: scrub(err) };
  return {
    type: err.name,
    message: scrub(err.message),
    ...(err.code !== undefined ? { code: err.code } : {}),
    ...(err.cause ? { cause: scrub(err.cause.message ?? err.cause) } : {}),
    stack: scrub(err.stack ?? ""),
  };
}

const SECRET_FIELDS = ["email", "login", "password", "code", "cookie", "authorization"];

const requests = new AsyncLocalStorage();

/** Run `fn` so that everything it logs, however deep, is tied to this request. */
export const runWithRequest = (context, fn) => requests.run(context, fn);

/** For a callback that a library calls outside the request's async context, as multer does. */
export const keepRequest = (fn) => AsyncLocalStorage.bind(fn);

function requestFields() {
  const context = requests.getStore();
  if (!context) return {};
  // Remembered, because logging out destroys the session before the request line is written.
  context.userId = context.req.session?.user?.id ?? context.userId;
  return { reqId: context.reqId, ...(context.userId ? { userId: context.userId } : {}) };
}

const root = pino(
  {
    enabled: process.env.NODE_ENV !== "test",
    base: { service: "api" },
    timestamp: pino.stdTimeFunctions.isoTime,
    formatters: { level: (level) => ({ level }) },
    serializers: { err: serializeError },
    redact: SECRET_FIELDS,
    mixin: requestFields,
  },
  process.stdout
);

export const createLogger = (module) => root.child({ module });

/**
 * Breadcrumbs for a multi-step process: `started`, its steps, then `done` or `failed`. Fields
 * given at any point stay on every later line, so the last one stands on its own. Log a step
 * written in a transaction only after the commit.
 *
 * An unfinished flow is failed by the error middleware (`failCurrentFlow`), so a handler needs
 * its own catch only when it answers the error itself. A refusal (4xx) leaves the flow open:
 * the request line, which has the same reqId, carries the reason.
 *
 * @param {{ resumed?: boolean }} options - `resumed` for a process continued in a later request
 */
export function startFlow(log, flow, fields = {}, { resumed = false } = {}) {
  const startedAt = performance.now();
  const known = { ...fields };
  let last = null;
  let open = true;

  const write = (level, step, extra) =>
    log[level]({ flow, step, ...known, ...extra, ms: Math.round(performance.now() - startedAt) }, `${flow} ${step}`);

  const step = (name, more = {}) => {
    Object.assign(known, more);
    last = name;
    write("info", name);
  };

  const api = {
    step,
    done(more) {
      open = false;
      step("done", more);
    },
    fail(err) {
      open = false;
      write("error", "failed", { after: last, err });
    },
    get open() {
      return open;
    },
  };

  const context = requests.getStore();
  if (context) context.flow = api;
  step(resumed ? "resumed" : "started");
  return api;
}

/** Fail the request's unfinished flow, if there is one. Returns whether it logged the error. */
export function failCurrentFlow(err) {
  const flow = requests.getStore()?.flow;
  if (!flow?.open) return false;
  flow.fail(err);
  return true;
}
