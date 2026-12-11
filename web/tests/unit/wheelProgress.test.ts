import { describe, it, expect } from "vitest";
import { progressFraction, milestonePositions, isSteamStoreAppUrl, landingRotation } from "../../utils/wheel";

const TIERS = [
  { threshold: 300, capEur: 5, label: "до 5 €" },
  { threshold: 500, capEur: 15, label: "до 15 €" },
  { threshold: 1100, capEur: 30, label: "до 30 €" },
];

describe("wheel progress", () => {
  it("fills relative to the top milestone and never overflows", () => {
    expect(progressFraction(0, TIERS)).toBe(0);
    expect(progressFraction(550, TIERS)).toBe(0.5);
    expect(progressFraction(1100, TIERS)).toBe(1);
    expect(progressFraction(2400, TIERS)).toBe(1);
  });

  it("places the milestone markers proportionally", () => {
    expect(milestonePositions(TIERS)).toEqual([300 / 1100, 500 / 1100, 1]);
  });
});

describe("isSteamStoreAppUrl (client guard)", () => {
  it.each([
    ["https://store.steampowered.com/app/1145360/Hades/", true],
    ["https://store.steampowered.com/app/10", true],
    ["  https://store.steampowered.com/app/10/  ", true],
    ["http://store.steampowered.com/app/10/", false],
    ["https://store.steampowered.com.evil.com/app/10/", false],
    ["https://store.steampowered.com/sub/10/", false],
    ["https://store.steampowered.com/app/abc/", false],
    ["Hades", false],
  ])("%s → %s", (url, expected) => {
    expect(isSteamStoreAppUrl(url)).toBe(expected);
  });
});

describe("landingRotation", () => {
  it("always turns forward and lands the target under the pointer", () => {
    for (const [current, target] of [[0, 90], [1234, 10], [720, 0], [359, 359]]) {
      const r = landingRotation(current, target);
      expect(r).toBeGreaterThan(current + 360 * 4);
      expect(((r + target) % 360 + 360) % 360).toBeCloseTo(0);
    }
  });
});
