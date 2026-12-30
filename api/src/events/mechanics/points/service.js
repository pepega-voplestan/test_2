/**
 * The points mechanic's reads and writes: the only code that touches event_points_scores
 * and event_points_spins. The server alone picks each result (FR-023); a front end only
 * draws what `publicView` returns.
 */
import crypto from "crypto";
import { prisma } from "../../../db.js";
import { createLogger } from "../../../logger.js";
import { withPlayTx } from "../../play.js";
import { EventError, formatWait } from "../../errors.js";
import { dbClock } from "../../locks.js";
import { EVENT_CURRENCY } from "../../rewards.js";
import { milestones, topRewards } from "./config.js";
import { rankingWhere, RANKING_ORDER } from "./awards.js";

const log = createLogger("events");

const TOP_TTL_MS = 15_000;
const topCache = new Map();

export const clearTopCache = (eventId) => topCache.delete(eventId);

export function publicView(event) {
  const config = event.game_config;
  const entry = ({ title, cap_minor }) => ({ title, cap_minor });
  return {
    outcomes: config.source.outcomes.map(({ label, points, weight, jackpot }) => ({ label, points, weight, jackpot })),
    allowance: config.allowance,
    milestones: milestones(config).map((r) => ({ min_points: r.min_points, ...entry(r) })),
    top_rewards: topRewards(config).map((r) => ({ top_rank: r.top_rank, ...entry(r) })),
    top_list_size: config.top_list_size ?? 0,
    currency: EVENT_CURRENCY,
  };
}

export async function topList(event) {
  const size = event.game_config.top_list_size ?? 0;
  if (size <= 0) return [];
  const hit = topCache.get(event.id);
  if (hit && Date.now() - hit.at < TOP_TTL_MS && hit.size >= size) return hit.rows.slice(0, size);
  const scores = await prisma.eventPointsScore.findMany({
    where: rankingWhere(event.id),
    orderBy: RANKING_ORDER,
    take: size,
    select: { points: true, user: { select: { username: true } } },
  });
  const rows = scores.map((s, i) => ({ place: i + 1, username: s.user.username, points: s.points }));
  topCache.set(event.id, { rows, size, at: Date.now() });
  return rows;
}

/** 1-based place in the ranking order, or null for a banned participant, who does not count. */
async function placeOf(event, score, participant, banned) {
  if (banned) return null;
  const ahead = [{ points: { gt: score.points } }];
  if (score.reached_points_at) {
    ahead.push({ points: score.points, reached_points_at: { lt: score.reached_points_at } });
    ahead.push({ points: score.points, reached_points_at: score.reached_points_at, participant: { joined_at: { lt: participant.joined_at } } });
  } else {
    ahead.push({ points: score.points, reached_points_at: { not: null } });
    ahead.push({ points: score.points, reached_points_at: null, participant: { joined_at: { lt: participant.joined_at } } });
  }
  return (await prisma.eventPointsScore.count({ where: { ...rankingWhere(event.id), OR: ahead } })) + 1;
}

/** The `game` part of the page state: the viewer's points block (null before joining) and the top list. */
export async function pageState(event, participant, viewer) {
  const top = await topList(event);
  if (!participant) return { me: null, top };
  const score = await prisma.eventPointsScore.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: participant.user_id } } });
  const { periodKey, nextPeriodStart } = await dbClock(prisma);
  const used = await prisma.eventPointsSpin.count({ where: { event_id: event.id, user_id: participant.user_id, period_key: periodKey } });
  const playsLeft = Math.max(0, event.game_config.allowance.per_period - used);
  const points = score?.points ?? 0;
  const next = milestones(event.game_config).find((m) => m.min_points > points);
  return {
    me: {
      points,
      place: score ? await placeOf(event, score, participant, Boolean(viewer?.is_banned)) : null,
      next_milestone: next ? { min_points: next.min_points, remaining: next.min_points - points } : null,
      plays_left: playsLeft,
      next_play_at: playsLeft === 0 ? nextPeriodStart.toISOString() : null,
    },
    top,
  };
}

/** Called inside the join transaction: every participant of a points event has exactly one score row. */
export function onJoin(tx, { event, participant }) {
  clearTopCache(event.id);
  return tx.eventPointsScore.create({ data: { event_id: event.id, user_id: participant.user_id } });
}

/** Weighted draw with a secure random source (FR-023). `randomInt` is injectable for tests only. */
export function draw(outcomes, randomInt = crypto.randomInt) {
  const total = outcomes.reduce((sum, o) => sum + o.weight, 0);
  let roll = randomInt(0, total);
  let index = 0;
  while (roll >= outcomes[index].weight) {
    roll -= outcomes[index].weight;
    index++;
  }
  return index;
}

/** A spin's result, rebuilt from the frozen rules by index, so a replay answers the same. */
function resultOf(event, spin) {
  const outcome = event.game_config.source.outcomes[spin.outcome_index];
  return { outcome_index: spin.outcome_index, label: outcome?.label ?? "", points: spin.points, jackpot: Boolean(outcome?.jackpot) };
}

/** One play (FR-021 to FR-026), inside the shell's withPlayTx. */
export async function play(event, userId, idempotencyKey, randomInt) {
  const { replayed, value: spin } = await withPlayTx(event, userId, {
    replay: (tx) => tx.eventPointsSpin.findUnique({
      where: { event_id_user_id_idempotency_key: { event_id: event.id, user_id: userId, idempotency_key: idempotencyKey } },
    }),
  }, async (tx, { dbNow, periodKey, nextPeriodStart }) => {
    const used = await tx.eventPointsSpin.count({ where: { event_id: event.id, user_id: userId, period_key: periodKey } });
    if (used >= event.game_config.allowance.per_period) {
      throw new EventError(429, `Следующая попытка через ${formatWait(nextPeriodStart.getTime() - dbNow.getTime())}`, { next_play_at: nextPeriodStart.toISOString() });
    }
    const index = draw(event.game_config.source.outcomes, randomInt);
    const points = event.game_config.source.outcomes[index].points;
    const created = await tx.eventPointsSpin.create({
      data: { event_id: event.id, user_id: userId, idempotency_key: idempotencyKey, period_key: periodKey, outcome_index: index, points, created_at: dbNow },
    });
    await tx.eventPointsScore.update({
      where: { event_id_user_id: { event_id: event.id, user_id: userId } },
      data: { points: { increment: points }, ...(points > 0 ? { reached_points_at: dbNow } : {}) },
    });
    return created;
  });
  if (!replayed) clearTopCache(event.id);
  log.info({ flow: "event_play", step: "done", eventId: event.id, spinId: spin.id, points: spin.points, replayed }, "event_play done");
  return { result: resultOf(event, spin), replayed };
}
