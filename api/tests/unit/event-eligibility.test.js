import { describe, it, expect } from "vitest";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";
import { evaluateEligibility, countShouts, REASON_TEXT } from "../../src/events/eligibility.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const table = JSON.parse(fs.readFileSync(path.resolve(here, "../../../specs/014-events-platform/contracts/eligibility-cases.json"), "utf-8"));

describe("evaluateEligibility (shared case table)", () => {
  for (const c of table.cases) {
    it(c.name, () => {
      expect(evaluateEligibility(c.eligibility, { user: c.user, shoutCount: countShouts(c.shouts) })).toEqual(c.expected);
    });
  }

  it("every reason code has Russian text", () => {
    for (const c of table.cases) for (const r of c.expected.reasons) expect(REASON_TEXT[r]).toMatch(/[А-Яа-я]/);
  });
});
