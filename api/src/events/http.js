/** HTTP helpers shared by the shell routes and the mechanics' routers. No business rules here. */
import { asyncHandler } from "../helpers/common.js";
import { ruErrorMap } from "../helpers/validation.js";
import { EventError } from "./errors.js";

export const serverNow = () => new Date().toISOString();

/** Zod parse; a failure becomes a 400 EventError with the Russian message and the field. */
export function parseBody(schema, body) {
  const parsed = schema.safeParse(body ?? {}, { errorMap: ruErrorMap });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new EventError(400, issue?.message || "Неверный запрос", issue?.path?.length ? { field: issue.path.join(".") } : {});
  }
  return parsed.data;
}

/** Wrap a handler so an EventError becomes its status and body; anything else goes to the error middleware. */
export const handle = (fn) => asyncHandler(async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err instanceof EventError) {
      return res.status(err.status).json({ error: err.message, ...(err.extra ?? {}) });
    }
    throw err;
  }
});
