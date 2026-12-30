/** The request line and the final error handler. */
import crypto from "crypto";
import { createLogger, failCurrentFlow, runWithRequest } from "./logger.js";

const log = createLogger("http");

const SLOW_MS = 1000;
const READS = new Set(["GET", "HEAD", "OPTIONS"]);
// The health check runs every few seconds; the SSE stream stays open for hours, and nginx logs both ends of it.
const SKIPPED = new Set(["/api/v1/health", "/api/v1/events"]);
const REQUEST_ID = /^[\w-]{8,64}$/;

/**
 * One line per finished request that is a write, a refusal, a failure or slow; fast successful
 * reads are in the nginx log. `reason` is the error message the client was sent, so no route
 * has to log its own refusals.
 */
export function requestLog(req, res, next) {
  const sent = req.get("x-request-id");
  const context = { req, reqId: REQUEST_ID.test(sent ?? "") ? sent : crypto.randomUUID() };
  // Without the query string: it can hold search text.
  const path = req.originalUrl.split("?")[0];
  if (SKIPPED.has(path)) return runWithRequest(context, next);

  const startedAt = performance.now();
  let reason;
  const json = res.json;
  res.json = function (body) {
    if (res.statusCode >= 400 && typeof body?.error === "string") reason = body.error;
    return json.call(this, body);
  };

  res.on("close", () => {
    const ms = Math.round(performance.now() - startedAt);
    const status = res.statusCode;
    if (READS.has(req.method) && status < 400 && ms < SLOW_MS) return;
    // Socket events do not run in the request's async context.
    runWithRequest(context, () => {
      log[status >= 500 ? "error" : "info"]({
        method: req.method,
        path,
        status,
        ms,
        ip: req.ip,
        ...(reason ? { reason } : {}),
        ...(res.writableFinished ? {} : { aborted: true }),
      }, "request");
    });
  });

  runWithRequest(context, next);
}

/** Last middleware: whatever a route did not handle. A client error (4xx) is explained by the request line alone. */
export function errorHandler(err, req, res, next) {
  const status = err.status >= 400 && err.status < 600 ? err.status : 500;
  if (status >= 500 && !failCurrentFlow(err)) log.error({ err }, "unhandled error");
  if (res.headersSent) return next(err);
  res.status(status).json({ error: "Что-то пошло не так" });
}
