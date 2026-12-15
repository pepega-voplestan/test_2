import rateLimit from "express-rate-limit";

/** Matches writes on /api/v1/events/:slug/<something>; never the bare SSE path. */
export const EVENT_WRITE_PATH = /^\/api\/v1\/events\/[^/]+\/.+/;

/**
 * Same budget as shout creation (FR-054, R13), keyed per user. Guests are skipped:
 * every event route refuses them with 401 anyway, and a 429 must never come first.
 */
export function createEventLimiter({ max = 100, windowMs = 10 * 60_000 } = {}) {
  const limiter = rateLimit({
    windowMs,
    max,
    keyGenerator: (req) => req.session?.user?.id || req.ip,
    skip: (req) => !req.session?.user,
    message: { error: "Слишком много запросов. Подождите немного" },
  });
  return (req, res, next) => (req.method === "POST" || req.method === "PUT" ? limiter(req, res, next) : next());
}
