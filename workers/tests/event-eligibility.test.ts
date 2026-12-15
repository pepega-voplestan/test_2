import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { evaluateEligibility, countShouts } from "../src/helpers/event-eligibility.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.resolve(here, "../../specs/014-events-platform/contracts/eligibility-cases.json"), "utf-8"));

describe("worker evaluateEligibility (same cases as the API, R8)", () => {
  for (const c of table.cases) {
    it(c.name, () => {
      expect(evaluateEligibility(c.eligibility, { user: c.user, shoutCount: countShouts(c.shouts) })).toEqual(c.expected);
    });
  }
});
