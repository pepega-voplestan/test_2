/**
 * The points mechanic's award calculation, a TS copy of api/src/events/mechanics/points/awards.js.
 * Both are pinned to specs/014-events-platform/contracts/points-awards-cases.json (plan,
 * Complexity Tracking): the worker shares only the database with the API.
 */
import type { Prisma } from "@prisma/client";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";

export type Reward = { title: string; cap_minor: number; min_points?: number; top_rank?: number };
export type PointsConfig = { rewards: Reward[] };
export type Ranked = { user_id: string; points: number };

/** Top places by rank first, then every other participant's highest milestone reached; one award each. */
export function assignAwards(ranked: Ranked[], config: PointsConfig): { user_id: string; reward: Reward }[] {
  const awards = new Map<string, Reward>();
  const tops = config.rewards.filter((r) => r.top_rank != null).sort((a, b) => a.top_rank! - b.top_rank!);
  for (const reward of tops) {
    const winner = ranked[reward.top_rank! - 1];
    if (winner) awards.set(winner.user_id, reward);
  }
  const byThresholdDesc = config.rewards.filter((r) => r.min_points != null).sort((a, b) => b.min_points! - a.min_points!);
  for (const p of ranked) {
    if (awards.has(p.user_id)) continue;
    const reached = byThresholdDesc.find((m) => m.min_points! <= p.points);
    if (reached) awards.set(p.user_id, reached);
  }
  return ranked.filter((p) => awards.has(p.user_id)).map((p) => ({ user_id: p.user_id, reward: awards.get(p.user_id)! }));
}

/** The ranking order (data model): not banned, not the system account; points, then who got there first, then who joined first. */
export async function computeAwards(tx: Prisma.TransactionClient, event: { id: string; game_config: Prisma.JsonValue }) {
  const ranked = await tx.eventPointsScore.findMany({
    where: { event_id: event.id, user_id: { not: SYSTEM_USER_ID }, user: { is_banned: 0 } },
    orderBy: [{ points: "desc" }, { reached_points_at: { sort: "asc", nulls: "last" } }, { participant: { joined_at: "asc" } }],
    select: { user_id: true, points: true },
  });
  return assignAwards(ranked, event.game_config as unknown as PointsConfig);
}
