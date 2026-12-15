/**
 * Events platform HTTP layer (contracts/events-api.md). Thin: parse with Zod, call a
 * service, map EventError to its status. No business rules here.
 * Never register the bare /events path: GET /api/v1/events is the SSE stream (R1).
 */
import { Router } from "express";
import { requireAuth } from "../auth.js";
import { asyncHandler } from "../helpers/common.js";
import { actBodySchema, steamChoiceBodySchema, steamProfileBodySchema, ruErrorMap } from "../helpers/validation.js";
import { buildPageState, awardDto } from "../events/event-service.js";
import { requireEventPhase } from "../events/gate.js";
import { EventError } from "../events/errors.js";
import * as participation from "../events/participation-service.js";
import * as awards from "../events/award-service.js";

const router = Router();

const serverNow = () => new Date().toISOString();

function parse(schema, body) {
  const parsed = schema.safeParse(body ?? {}, { errorMap: ruErrorMap });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new EventError(400, issue?.message || "Неверный запрос", issue?.path?.length ? { field: issue.path.join(".") } : {});
  }
  return parsed.data;
}

/** Wrap a handler so an EventError becomes its status and body; anything else goes to the error middleware. */
const handle = (fn) => asyncHandler(async (req, res, next) => {
  try {
    await fn(req, res, next);
  } catch (err) {
    if (err instanceof EventError) {
      return res.status(err.status).json({ error: err.message, ...(err.extra ?? {}) });
    }
    throw err;
  }
});

router.get("/events/:slug", requireAuth, requireEventPhase(), handle(async (req, res) => {
  res.json(await buildPageState(req.event, req.session.user.id));
}));

router.post("/events/:slug/join", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const steam = parse(steamProfileBodySchema, req.body);
  const result = await participation.join(req.session.user.id, req.event, steam);
  res.status(201).json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/steam-profile", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const steam = parse(steamProfileBodySchema, req.body);
  const result = await participation.changeSteamProfile(req.session.user.id, req.event, steam);
  res.json({ ...result, server_now: serverNow() });
}));

// Any visible phase here: the service decides "active" after the idempotency lookup, so a
// retry after ends_at still gets its stored result (contract, POST /act).
router.post("/events/:slug/act", requireAuth, requireEventPhase(), handle(async (req, res) => {
  const body = parse(actBodySchema, req.body);
  const result = await participation.act(req.session.user.id, req.event, body);
  res.json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/awards/:id/choice", requireAuth, requireEventPhase("claiming"), handle(async (req, res) => {
  const body = parse(steamChoiceBodySchema, req.body);
  const saved = await awards.setChoice(req.session.user.id, req.event, req.params.id, body);
  res.json({ award: awardDto(saved, req.eventPhase), server_now: serverNow() });
}));

export default router;
