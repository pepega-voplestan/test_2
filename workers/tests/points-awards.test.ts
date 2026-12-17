import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { readFileSync } from "fs";
import { prisma, cleanEvents, user, endedEvent, participant } from "./event-db.js";
import { assignAwards, computeAwards, type Reward } from "../src/mechanics/points.js";
import { SYSTEM_USER_ID } from "../src/helpers/system-user.js";

type Expected = [string, string][];
const cases = JSON.parse(readFileSync(new URL("../../specs/014-events-platform/contracts/points-awards-cases.json", import.meta.url), "utf8")) as {
  cases: { name: string; rewards: Reward[]; ranked: { user_id: string; points: number }[]; expected: Expected }[];
  database: { name: string; rewards: Reward[]; participants: { user_id: string; points: number; is_banned?: number; reached_points_at: string | null; joined_at: string }[]; expected: Expected }[];
};

describe("points awards (shared cases)", () => {
  for (const c of cases.cases) {
    it(c.name, () => {
      expect(assignAwards(c.ranked, { rewards: c.rewards }).map((a) => [a.user_id, a.reward.title])).toEqual(c.expected);
    });
  }
});

describe("points awards (shared cases, ranking in the database)", () => {
  beforeEach(cleanEvents);
  afterAll(cleanEvents);

  for (const c of cases.database) {
    it(c.name, async () => {
      const e = await endedEvent({ rewards: c.rewards });
      const ids = new Map<string, string>();
      for (const p of c.participants) {
        const id = p.user_id === SYSTEM_USER_ID ? SYSTEM_USER_ID : (await user({ is_banned: p.is_banned ?? 0 })).id;
        ids.set(p.user_id, id);
        await participant(e.id, id, { points: p.points, reachedAt: p.reached_points_at ? new Date(p.reached_points_at) : undefined, joinedAt: new Date(p.joined_at) });
      }
      const byId = new Map([...ids].map(([name, id]) => [id, name]));
      const awards = await prisma.$transaction((tx) => computeAwards(tx, e));
      expect(awards.map((a) => [byId.get(a.user_id), (a.reward as Reward).title])).toEqual(c.expected);
    });
  }
});
