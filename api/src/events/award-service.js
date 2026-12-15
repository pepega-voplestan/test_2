/**
 * The only writer of event_awards and event_prizes.remaining in the API.
 * Every status change goes through assertTransition. An award never moves to another
 * participant; the worker fixes awards at ends_at and forfeits the unclaimed ones at
 * claim_ends_at.
 */
import { prisma } from "../db.js";
import { getPhase, requirePhase } from "./gate.js";
import { getPrizeKind } from "./prize-kinds/index.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { assertTransition, canChoose, LIVE_STATUSES } from "./award-transitions.js";
import { dbClock, lockParticipant } from "./locks.js";
import { createNotifier } from "./notify.js";
import { EventError } from "./errors.js";
import { isSteamTaken, STEAM_TAKEN } from "./participation-service.js";

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 };
const AWARD_INCLUDE = { prize: true, event: true };

async function loadAward(tx, awardId) {
  const award = await tx.eventAward.findUnique({ where: { id: awardId }, include: AWARD_INCLUDE });
  if (!award) throw new EventError(404, "Приз не найден");
  return award;
}

/** Give one unit of a limited prize back; unlimited prizes have remaining = null. */
const returnStock = (tx, prizeId) =>
  tx.eventPrize.updateMany({ where: { id: prizeId, remaining: { not: null } }, data: { remaining: { increment: 1 } } });

/* ───────────── User: set or change an award's game (FR-035) ───────────── */

export async function setChoice(userId, event, awardId, body) {
  const award = await prisma.eventAward.findUnique({ where: { id: awardId }, include: AWARD_INCLUDE });
  if (!award || award.user_id !== userId || award.event_id !== event.id) throw new EventError(404, "Приз не найден");
  const { result } = await checkEligibility(prisma, userId, event.eligibility);
  if (!result.eligible) throw new EventError(403, "Вы не можете участвовать в этом событии", { reasons: reasonTexts(result.reasons) });
  if (!canChoose(award.status, getPhase(event, new Date()))) throw new EventError(409, "Изменить выбор уже нельзя");

  // The price lookup runs outside any lock.
  const checked = await getPrizeKind(award.prize.kind).validateChoice(body, award.prize);
  if (!checked.ok) throw new EventError(checked.status, checked.error);

  return prisma.$transaction(async (tx) => {
    await lockParticipant(tx, event.id, userId);
    const { dbNow } = await dbClock(tx);
    const phase = await requirePhase(tx, event, dbNow, ["claiming"]);
    const current = await loadAward(tx, awardId);
    if (!canChoose(current.status, phase)) throw new EventError(409, "Изменить выбор уже нельзя");
    assertTransition(current.status, "chosen");
    return tx.eventAward.update({
      where: { id: awardId },
      data: { status: "chosen", choice: checked.choice, reason: null },
      include: AWARD_INCLUDE,
    });
  }, TX_OPTIONS);
}

/* ───────────── Admin: the award queue (FR-046, FR-047) ───────────── */

/** Admin award changes run only while the event is claiming: after claim_ends_at every live award is gone. */
async function adminAwardTx(awardId, fn) {
  const notifier = createNotifier();
  const result = await prisma.$transaction(async (tx) => {
    const award = await loadAward(tx, awardId);
    await lockParticipant(tx, award.event_id, award.user_id);
    const current = await loadAward(tx, awardId);
    const { dbNow } = await dbClock(tx);
    await requirePhase(tx, current.event, dbNow, ["claiming"]);
    return fn(tx, current, notifier, dbNow);
  }, TX_OPTIONS);
  notifier.flush();
  return result;
}

export function deliver(awardId) {
  return adminAwardTx(awardId, async (tx, award, notifier, dbNow) => {
    if (award.status !== "chosen") throw new EventError(409, "Выдать можно только приз с выбранной игрой");
    assertTransition(award.status, "delivered");
    const updated = await tx.eventAward.update({ where: { id: award.id }, data: { status: "delivered", delivered_at: dbNow }, include: AWARD_INCLUDE });
    await notifier.notifyAward(tx, updated, "event_award_delivered");
    return updated;
  });
}

export function reject(awardId, reason) {
  return adminAwardTx(awardId, async (tx, award, notifier) => {
    if (award.status !== "chosen") throw new EventError(409, "Отклонить можно только приз с выбранной игрой");
    assertTransition(award.status, "rejected");
    const updated = await tx.eventAward.update({ where: { id: award.id }, data: { status: "rejected", reason }, include: AWARD_INCLUDE });
    await notifier.notifyAward(tx, updated, "event_award_rejected");
    return updated;
  });
}

/** «Аннулировать»: the prize goes to nobody; a limited prize gets its unit back (FR-033). */
export function forfeit(awardId, reason) {
  return adminAwardTx(awardId, async (tx, award, notifier) => {
    assertTransition(award.status, "forfeited", { forfeitReason: "admin" });
    const updated = await tx.eventAward.update({
      where: { id: award.id },
      data: { status: "forfeited", forfeit_reason: "admin", reason },
      include: AWARD_INCLUDE,
    });
    await returnStock(tx, award.prize_id);
    await notifier.notifyAward(tx, updated, "event_award_forfeited");
    return updated;
  });
}

/**
 * «Сменить профиль Steam», from one of the participant's awards (FR-041). `steam` is the
 * parsed steamProfileBodySchema. Updates the participant and every live award's target.
 */
export async function changeSteamProfile(awardId, steam) {
  try {
    return await prisma.$transaction(async (tx) => {
      const award = await loadAward(tx, awardId);
      await lockParticipant(tx, award.event_id, award.user_id);
      const participant = await tx.eventParticipant.findUnique({
        where: { event_id_user_id: { event_id: award.event_id, user_id: award.user_id } },
      });
      const kindData = { ...participant.kind_data, steam: { url: steam.url } };
      await tx.eventParticipant.update({ where: { id: participant.id }, data: { steam_id: steam.steam_id, kind_data: kindData } });
      const { count } = await tx.eventAward.updateMany({
        where: { event_id: award.event_id, user_id: award.user_id, status: { in: LIVE_STATUSES } },
        data: { target: kindData },
      });
      return { kind_data: kindData, awards_updated: count };
    }, TX_OPTIONS);
  } catch (err) {
    if (isSteamTaken(err)) throw new EventError(409, STEAM_TAKEN);
    throw err;
  }
}
