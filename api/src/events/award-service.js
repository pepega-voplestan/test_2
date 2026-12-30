/**
 * The only writer of event_awards in the API. Every status change goes through
 * assertTransition. An award never moves to another participant, and no job changes it
 * after fixing: what is left after «Выбрать игру до» waits for the admin (FR-038).
 */
import { prisma } from "../db.js";
import { createLogger } from "../logger.js";
import { getPhase, requirePhase } from "./gate.js";
import { REASON_TEXT } from "./eligibility.js";
import { assertTransition, canChoose } from "./award-transitions.js";
import { dbClock, lockParticipant } from "./locks.js";
import { createNotifier } from "./notify.js";
import { EventError } from "./errors.js";
import { choiceFromStoreLink } from "./rewards.js";
import { clearEventCache } from "./event-service.js";
import { meDto, withSteamUniqueness } from "./participation-service.js";

const log = createLogger("events");

/** Call after the commit. `userId` on the line is whoever acted; the winner is `winnerId`. */
const logAwardChange = (from, award) =>
  log.info({ flow: "award_change", awardId: award.id, eventId: award.event_id, winnerId: award.user_id, from, to: award.status }, "award status changed");

const TX_OPTIONS = { timeout: 30_000, maxWait: 10_000 };
const AWARD_INCLUDE = { event: true, participant: true };

export const REJECT_CLOSED = "Событие закрыто — пользователь уже не сможет выбрать другую игру. Подарите или аннулируйте приз";

async function loadAward(tx, awardId) {
  const award = await tx.eventAward.findUnique({ where: { id: awardId }, include: AWARD_INCLUDE });
  if (!award) throw new EventError(404, "Приз не найден");
  return award;
}

/* ───────────── User: set or change an award's game (FR-035, FR-036) ───────────── */

export async function setChoice(userId, event, awardId, { app_url }) {
  const award = await prisma.eventAward.findUnique({ where: { id: awardId } });
  if (!award || award.user_id !== userId || award.event_id !== event.id) throw new EventError(404, "Приз не найден");
  // Only a ban, as when awards are fixed: a winner who later fell below the entry conditions keeps the award (FR-016).
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { is_banned: true } });
  if (user?.is_banned) throw new EventError(403, "Вы не можете участвовать в этом событии", { reasons: [REASON_TEXT.banned] });
  const choice = choiceFromStoreLink(app_url);
  if (!choice) throw new EventError(400, "Нужна ссылка на страницу игры в магазине Steam", { field: "app_url" });

  let from;
  const updated = await prisma.$transaction(async (tx) => {
    await lockParticipant(tx, event.id, userId);
    const { dbNow } = await dbClock(tx);
    const phase = await requirePhase(tx, event, dbNow, ["claiming"]);
    const current = await loadAward(tx, awardId);
    if (!canChoose(current.status, phase)) throw new EventError(409, "Изменить выбор уже нельзя");
    assertTransition(current.status, "chosen");
    from = current.status;
    return tx.eventAward.update({ where: { id: awardId }, data: { status: "chosen", choice, reason: null } });
  }, TX_OPTIONS);
  logAwardChange(from, updated);
  clearEventCache();
  return updated;
}

/* ───────────── Admin: the award queue (FR-046, FR-047) ───────────── */

/** Admin award changes work in any phase once awards are fixed; only «Отклонить» needs claiming. */
async function adminAwardTx(awardId, fn) {
  const notifier = createNotifier();
  let from;
  const result = await prisma.$transaction(async (tx) => {
    const award = await loadAward(tx, awardId);
    await lockParticipant(tx, award.event_id, award.user_id);
    const current = await loadAward(tx, awardId);
    if (!current.event.awards_fixed_at) throw new EventError(409, "Призы этого события ещё не зафиксированы");
    from = current.status;
    const { dbNow } = await dbClock(tx);
    return fn(tx, current, notifier, dbNow);
  }, TX_OPTIONS);
  logAwardChange(from, result);
  notifier.flush();
  clearEventCache();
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
  return adminAwardTx(awardId, async (tx, award, notifier, dbNow) => {
    if (award.status !== "chosen") throw new EventError(409, "Отклонить можно только приз с выбранной игрой");
    if (getPhase(award.event, dbNow) !== "claiming") throw new EventError(409, REJECT_CLOSED);
    assertTransition(award.status, "rejected");
    const updated = await tx.eventAward.update({ where: { id: award.id }, data: { status: "rejected", reason }, include: AWARD_INCLUDE });
    await notifier.notifyAward(tx, updated, "event_award_rejected");
    return updated;
  });
}

/** «Аннулировать»: the reward goes to nobody (FR-033). */
export function forfeit(awardId, reason) {
  return adminAwardTx(awardId, async (tx, award, notifier) => {
    assertTransition(award.status, "forfeited");
    const updated = await tx.eventAward.update({ where: { id: award.id }, data: { status: "forfeited", reason }, include: AWARD_INCLUDE });
    await notifier.notifyAward(tx, updated, "event_award_forfeited");
    return updated;
  });
}

/** «Сменить профиль Steam», from one of the participant's awards (FR-041). `steam` is the parsed steamProfileBodySchema. */
export async function changeSteamProfile(awardId, steam) {
  const participant = await withSteamUniqueness(async (tx) => {
    const award = await loadAward(tx, awardId);
    await lockParticipant(tx, award.event_id, award.user_id);
    return tx.eventParticipant.update({ where: { id: award.participant.id }, data: { steam_id: steam.steam_id } });
  });
  log.info({ awardId, eventId: participant.event_id, participantUserId: participant.user_id, steamId: steam.steam_id }, "steam profile changed by admin");
  return meDto(participant);
}
