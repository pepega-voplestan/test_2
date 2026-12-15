/**
 * The only writer of event_participants and event_actions.
 */
import { prisma } from "../db.js";
import { requirePhase } from "./gate.js";
import { getMechanic } from "./mechanics/index.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { dbClock, lockEventFixShared, lockParticipant } from "./locks.js";
import { clearTopCache, computeMe } from "./event-service.js";
import { EventError, formatWait } from "./errors.js";

const TX_OPTIONS = { timeout: 15_000, maxWait: 10_000 };

export const STEAM_TAKEN = "Этот профиль Steam уже участвует";

function refuseIneligible(result) {
  if (!result.eligible) throw new EventError(403, "Вы не можете участвовать в этом событии", { reasons: reasonTexts(result.reasons) });
}

const findParticipant = (tx, eventId, userId) =>
  tx.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: eventId, user_id: userId } } });

/** The (event_id, steam_id) unique index is what keeps one Steam account to one participant (FR-042). */
export const isSteamTaken = (err) => err?.code === "P2002" && String(err.meta?.target ?? "").includes("steam_id");

/** Run a transaction whose insert or update may hit the steam_id unique index. */
async function withSteamUniqueness(fn) {
  try {
    return await prisma.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (isSteamTaken(err)) throw new EventError(409, STEAM_TAKEN);
    throw err;
  }
}

const steamKindData = (steam) => ({ steam: { url: steam.url } });

async function meFor(event, participant, userId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { is_banned: true } });
  return computeMe(event, participant, user);
}

/** Joining = submitting the Steam profile the gift goes to (FR-017, FR-041). `steam` is the parsed body. */
export async function join(userId, event, steam) {
  const participant = await withSteamUniqueness(async (tx) => {
    await lockParticipant(tx, event.id, userId);
    if (await findParticipant(tx, event.id, userId)) throw new EventError(409, "Вы уже участвуете");
    const { dbNow } = await dbClock(tx);
    await requirePhase(tx, event, dbNow, ["active"]);
    refuseIneligible((await checkEligibility(tx, userId, event.eligibility)).result);
    return tx.eventParticipant.create({
      data: { event_id: event.id, user_id: userId, steam_id: steam.steam_id, kind_data: steamKindData(steam), joined_at: dbNow },
    });
  });
  clearTopCache(event.id);
  return { me: await meFor(event, participant, userId) };
}

/** The participant changes their own link while the event is active; afterwards only the admin can (FR-041). */
export async function changeSteamProfile(userId, event, steam) {
  const participant = await withSteamUniqueness(async (tx) => {
    await lockParticipant(tx, event.id, userId);
    const current = await findParticipant(tx, event.id, userId);
    if (!current) throw new EventError(404, "Вы не участвуете в этом событии");
    const { dbNow } = await dbClock(tx);
    await requirePhase(tx, event, dbNow, ["active"]);
    return tx.eventParticipant.update({
      where: { id: current.id },
      data: { steam_id: steam.steam_id, kind_data: { ...current.kind_data, ...steamKindData(steam) } },
    });
  });
  return { me: await meFor(event, participant, userId) };
}

/**
 * One action (FR-021 to FR-026). Order matters (R3, R4):
 * locks → database clock → idempotency lookup → phase → allowance.
 * The idempotency hit comes before the phase check so a retry after ends_at
 * still gets its stored result instead of 410.
 */
export async function act(userId, event, { idempotency_key, input }) {
  const mechanic = getMechanic(event.mechanic);
  const { action, replayed, participant } = await prisma.$transaction(async (tx) => {
    await lockEventFixShared(tx, event.id);
    await lockParticipant(tx, event.id, userId);
    const { dbNow, periodKey, nextPeriodStart } = await dbClock(tx);

    const previous = await tx.eventAction.findUnique({
      where: { event_id_user_id_idempotency_key: { event_id: event.id, user_id: userId, idempotency_key } },
    });
    if (previous) return { action: previous, replayed: true, participant: await findParticipant(tx, event.id, userId) };

    await requirePhase(tx, event, dbNow, ["active"]);

    const current = await findParticipant(tx, event.id, userId);
    if (!current) throw new EventError(403, "Сначала укажите профиль Steam");
    refuseIneligible((await checkEligibility(tx, userId, event.eligibility)).result);

    const used = await tx.eventAction.count({ where: { event_id: event.id, user_id: userId, period_key: periodKey } });
    if (used >= event.game_config.allowance.per_period) {
      throw new EventError(429, `Следующая попытка через ${formatWait(nextPeriodStart.getTime() - dbNow.getTime())}`, { next_action_at: nextPeriodStart.toISOString() });
    }

    const outcome = mechanic.act({}, event, current, input);
    const created = await tx.eventAction.create({
      data: {
        event_id: event.id,
        user_id: userId,
        kind: outcome.kind,
        idempotency_key,
        period_key: periodKey,
        points_delta: outcome.pointsDelta,
        input,
        result: outcome.result,
        created_at: dbNow,
      },
    });
    const updated = await tx.eventParticipant.update({
      where: { id: current.id },
      data: {
        points: { increment: outcome.pointsDelta },
        last_action_at: dbNow,
        ...(outcome.pointsDelta > 0 ? { reached_points_at: dbNow } : {}),
      },
    });
    return { action: created, replayed: false, participant: updated };
  }, TX_OPTIONS);

  if (!replayed) clearTopCache(event.id);
  return { result: action.result, replayed, me: await meFor(event, participant, userId) };
}
