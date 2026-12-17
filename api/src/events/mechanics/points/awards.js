/**
 * Award calculation at the end of the active phase (FR-030). `assignAwards` is pure and
 * mirrored in workers/src/mechanics/points.ts; both are pinned to
 * specs/014-events-platform/contracts/points-awards-cases.json.
 */
import { SYSTEM_USER_ID } from "../../../helpers/system-user.js";
import { milestones, topRewards } from "./config.js";

/**
 * @param {{ user_id: string, points: number }[]} ranked - participants in the ranking order
 * @param {object} config - the frozen rules
 * @returns {{ user_id: string, reward: object }[]} at most one award per participant
 */
export function assignAwards(ranked, config) {
  const awards = new Map();
  topRewards(config).forEach((reward) => {
    const winner = ranked[reward.top_rank - 1];
    if (winner) awards.set(winner.user_id, reward);
  });
  const byThresholdDesc = milestones(config).reverse();
  for (const p of ranked) {
    if (awards.has(p.user_id)) continue;
    const reached = byThresholdDesc.find((m) => m.min_points <= p.points);
    if (reached) awards.set(p.user_id, reached);
  }
  return ranked.filter((p) => awards.has(p.user_id)).map((p) => ({ user_id: p.user_id, reward: awards.get(p.user_id) }));
}

/** The ranking order (data model): not banned, not the system account; points, then who got there first, then who joined first. */
export const rankingWhere = (eventId) => ({
  event_id: eventId,
  user_id: { not: SYSTEM_USER_ID },
  user: { is_banned: 0 },
});

export const RANKING_ORDER = [
  { points: "desc" },
  { reached_points_at: { sort: "asc", nulls: "last" } },
  { participant: { joined_at: "asc" } },
];

export async function computeAwards(tx, event) {
  const ranked = await tx.eventPointsScore.findMany({ where: rankingWhere(event.id), orderBy: RANKING_ORDER, select: { user_id: true, points: true } });
  return assignAwards(ranked, event.game_config);
}
