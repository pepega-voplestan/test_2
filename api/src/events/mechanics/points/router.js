/** The points mechanic's player endpoint (contracts/events-api.md, "Points mechanic routes"). */
import { Router } from "express";
import { requireAuth } from "../../../auth.js";
import { actBodySchema } from "../../../helpers/validation.js";
import { prisma } from "../../../db.js";
import { requireEventPhase } from "../../gate.js";
import { handle, parseBody, serverNow } from "../../http.js";
import { pageState, play } from "./service.js";

const router = Router();

const pointsOnly = (req, res, next) => (req.event.mechanic === "points" ? next() : res.status(404).json({ error: "Событие не найдено" }));

// Any visible phase here: withPlayTx decides "active" after the idempotency lookup, so a
// retry after ends_at still gets its stored result (contract, POST /act).
router.post("/events/:slug/act", requireAuth, requireEventPhase(), pointsOnly, handle(async (req, res) => {
  const { idempotency_key } = parseBody(actBodySchema, req.body);
  const userId = req.session.user.id;
  const { result, replayed } = await play(req.event, userId, idempotency_key);
  const participant = await prisma.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: req.event.id, user_id: userId } } });
  const viewer = await prisma.user.findUnique({ where: { id: userId }, select: { is_banned: true } });
  res.json({ result, replayed, game: await pageState(req.event, participant, viewer), server_now: serverNow() });
}));

export default router;
