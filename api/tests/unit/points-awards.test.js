import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { assignAwards } from "../../src/events/mechanics/points/awards.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.resolve(here, "../../../specs/014-events-platform/contracts/points-awards-cases.json"), "utf-8"));

// The database cases (ranking order, banned users, the system account) run against Postgres in the workers suite.
describe("points assignAwards (shared case table)", () => {
  for (const c of table.cases) {
    it(c.name, () => {
      expect(assignAwards(c.ranked, { rewards: c.rewards }).map((a) => [a.user_id, a.reward.title])).toEqual(c.expected);
    });
  }
});
