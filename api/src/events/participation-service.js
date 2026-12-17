/**
 * The only writer of event_participants. Joining also creates the mechanic's own rows, in
 * the same transaction (contracts/mechanic-interface.md, `onJoin`).
 */
import { prisma } from "../db.js";
import { requirePhase } from "./gate.js";
import { getMechanic } from "./mechanics/index.js";
import { checkEligibility, reasonTexts } from "./eligibility.js";
import { dbClock, lockEventFixShared, lockParticipant } from "./locks.js";
import { EventError } from "./errors.js";

const TX_OPTIONS = { timeout: 15_000, maxWait: 10_000 };

export const STEAM_TAKEN = "Этот профиль Steam уже участвует";

export const steamProfileUrl = (steamId) => `https://steamcommunity.com/profiles/${steamId}`;

export const meDto = (participant) => ({ steam_url: steamProfileUrl(participant.steam_id) });

const findParticipant = (tx, eventId, userId) =>
  tx.eventParticipant.findUnique({ where: { event_id_user_id: { event_id: eventId, user_id: userId } } });

/** The (event_id, steam_id) unique index is what keeps one Steam account to one participant (FR-042). */
export const isSteamTaken = (err) => err?.code === "P2002" && String(err.meta?.target ?? "").includes("steam_id");

/** Run a transaction whose insert or update may hit the steam_id unique index. */
export async function withSteamUniqueness(fn) {
  try {
    return await prisma.$transaction(fn, TX_OPTIONS);
  } catch (err) {
    if (isSteamTaken(err)) throw new EventError(409, STEAM_TAKEN);
    throw err;
  }
}

/** Joining = submitting the Steam profile the gift goes to (FR-017, FR-041). `steam` is the parsed body. */
export async function join(userId, event, steam) {
  const mechanic = getMechanic(event.mechanic);
  const participant = await withSteamUniqueness(async (tx) => {
    // Shared like a play: award fixing waits for a join in flight at ends_at, so the new participant is ranked.
    await lockEventFixShared(tx, event.id);
    await lockParticipant(tx, event.id, userId);
    if (await findParticipant(tx, event.id, userId)) throw new EventError(409, "Вы уже участвуете");
    const { dbNow } = await dbClock(tx);
    await requirePhase(tx, event, dbNow, ["active"]);
    const { result } = await checkEligibility(tx, userId, event.eligibility);
    if (!result.eligible) throw new EventError(403, "Вы не можете участвовать в этом событии", { reasons: reasonTexts(result.reasons) });
    const created = await tx.eventParticipant.create({
      data: { event_id: event.id, user_id: userId, steam_id: steam.steam_id, joined_at: dbNow },
    });
    await mechanic.onJoin(tx, { event, participant: created, dbNow });
    return created;
  });
  const viewer = await prisma.user.findUnique({ where: { id: userId }, select: { is_banned: true } });
  return { me: meDto(participant), game: await mechanic.pageState(event, participant, viewer) };
}

/** The participant changes their own link while the event is active; afterwards only the admin can (FR-041). */
export async function changeSteamProfile(userId, event, steam) {
  const participant = await withSteamUniqueness(async (tx) => {
    await lockParticipant(tx, event.id, userId);
    const current = await findParticipant(tx, event.id, userId);
    if (!current) throw new EventError(404, "Вы не участвуете в этом событии");
    const { dbNow } = await dbClock(tx);
    await requirePhase(tx, event, dbNow, ["active"]);
    return tx.eventParticipant.update({ where: { id: current.id }, data: { steam_id: steam.steam_id } });
  });
  return { me: meDto(participant) };
}
