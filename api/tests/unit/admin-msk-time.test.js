import { describe, it, expect } from "vitest";
import { toMskInput, fromMskInput, formatMsk } from "../../src/admin-msk-time.js";

describe("admin Moscow time", () => {
  it("12:00 МСК is 09:00Z, both ways", () => {
    expect(fromMskInput("2027-01-03T12:00")).toBe("2027-01-03T09:00:00.000Z");
    expect(toMskInput("2027-01-03T09:00:00.000Z")).toBe("2027-01-03T12:00");
  });
  it("crosses midnight correctly", () => {
    expect(fromMskInput("2027-01-01T01:30")).toBe("2026-12-31T22:30:00.000Z");
    expect(toMskInput("2026-12-31T22:30:00Z")).toBe("2027-01-01T01:30");
  });
  it("a «Зарегистрирован до» value round-trips unchanged", () => {
    const saved = fromMskInput("2026-12-20T00:00");
    expect(saved).toBe("2026-12-19T21:00:00.000Z");
    expect(toMskInput(saved)).toBe("2026-12-20T00:00");
  });
  it("empty or malformed input is no date", () => {
    expect(fromMskInput("")).toBeNull();
    expect(fromMskInput("2027-01-03")).toBeNull();
    expect(toMskInput(null)).toBe("");
  });
  it("formats with the МСК label", () => expect(formatMsk("2027-01-03T09:00:00Z")).toBe("03.01.2027, 12:00 (МСК)"));
});
