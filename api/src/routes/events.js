/**
 * Events HTTP layer, shell routes (contracts/events-api.md). Thin: parse with Zod, call a
 * service, map EventError to its status. Each mechanic mounts its own player routes below.
 * Never register the bare /events path: GET /api/v1/events is the SSE stream (R1).
 */
import { Router } from "express";
import { requireAuth } from "../auth.js";
import { createLogger, startFlow } from "../logger.js";
import { steamChoiceBodySchema, steamProfileBodySchema } from "../helpers/validation.js";
import { buildPageState } from "../events/event-service.js";
import { requireEventPhase } from "../events/gate.js";
import { handle, parseBody, serverNow } from "../events/http.js";
import { awardDto } from "../events/rewards.js";
import { mechanics } from "../events/mechanics/index.js";
import * as participation from "../events/participation-service.js";
import * as awards from "../events/award-service.js";
import { resolveSteamProfile } from "../events/steam-profile.js";

const router = Router();
const log = createLogger("events");

router.get("/events/:slug", requireAuth, requireEventPhase(), handle(async (req, res) => {
  res.json(await buildPageState(req.event, req.session.user.id));
}));

router.post("/events/:slug/join", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const body = parseBody(steamProfileBodySchema, req.body);
  const flow = startFlow(log, "event_join", { eventId: req.event.id });
  const steam = await resolveSteamProfile(body);
  flow.step("steam_resolved", { steamId: steam.steam_id });
  const result = await participation.join(req.session.user.id, req.event, steam);
  flow.done();
  res.status(201).json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/steam-profile", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const steam = await resolveSteamProfile(parseBody(steamProfileBodySchema, req.body));
  const result = await participation.changeSteamProfile(req.session.user.id, req.event, steam);
  log.info({ eventId: req.event.id, steamId: steam.steam_id }, "steam profile changed");
  res.json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/awards/:id/choice", requireAuth, requireEventPhase("claiming"), handle(async (req, res) => {
  const body = parseBody(steamChoiceBodySchema, req.body);
  const saved = await awards.setChoice(req.session.user.id, req.event, req.params.id, body);
  res.json({ award: awardDto(saved, req.eventPhase), server_now: serverNow() });
}));

for (const mechanic of Object.values(mechanics)) router.use(mechanic.router);

export default router;
