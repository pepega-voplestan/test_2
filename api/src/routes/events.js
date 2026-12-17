/**
 * Events HTTP layer, shell routes (contracts/events-api.md). Thin: parse with Zod, call a
 * service, map EventError to its status. Each mechanic mounts its own player routes below.
 * Never register the bare /events path: GET /api/v1/events is the SSE stream (R1).
 */
import { Router } from "express";
import { requireAuth } from "../auth.js";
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

router.get("/events/:slug", requireAuth, requireEventPhase(), handle(async (req, res) => {
  res.json(await buildPageState(req.event, req.session.user.id));
}));

router.post("/events/:slug/join", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const steam = await resolveSteamProfile(parseBody(steamProfileBodySchema, req.body));
  const result = await participation.join(req.session.user.id, req.event, steam);
  res.status(201).json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/steam-profile", requireAuth, requireEventPhase("active"), handle(async (req, res) => {
  const steam = await resolveSteamProfile(parseBody(steamProfileBodySchema, req.body));
  const result = await participation.changeSteamProfile(req.session.user.id, req.event, steam);
  res.json({ ...result, server_now: serverNow() });
}));

router.put("/events/:slug/awards/:id/choice", requireAuth, requireEventPhase("claiming"), handle(async (req, res) => {
  const body = parseBody(steamChoiceBodySchema, req.body);
  const saved = await awards.setChoice(req.session.user.id, req.event, req.params.id, body);
  res.json({ award: awardDto(saved, req.eventPhase), server_now: serverNow() });
}));

for (const mechanic of Object.values(mechanics)) router.use(mechanic.router);

export default router;
