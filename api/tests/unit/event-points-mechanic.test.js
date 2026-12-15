import { describe, it, expect } from "vitest";
import points, { configSchema, act, milestoneFor, nextMilestone, publicView } from "../../src/events/mechanics/points.js";
import { getMechanic } from "../../src/events/mechanics/index.js";
import { DEFAULT_EVENT_CONFIG } from "../fixtures/index.js";

const outcome = (o) => ({ label: "x", points: 10, weight: 1, jackpot: false, ...o });
const config = (outcomes) => ({ allowance: { per_period: 1, period: "calendar_day" }, source: { type: "weighted_draw", outcomes } });

describe("points configSchema", () => {
  it("refuses negative points", () => {
    expect(configSchema.safeParse(config([outcome({ points: -1 }), outcome()])).success).toBe(false);
  });
  it("refuses a non-positive weight", () => {
    const r = configSchema.safeParse(config([outcome({ weight: 0 }), outcome()]));
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toMatch(/Вес/);
  });
  it("accepts a 0-point outcome", () => {
    expect(configSchema.safeParse(config([outcome({ points: 0, label: "Мимо" }), outcome()])).success).toBe(true);
  });
  it("needs 2 to 24 outcomes", () => {
    expect(configSchema.safeParse(config([outcome()])).success).toBe(false);
    expect(configSchema.safeParse(config(Array.from({ length: 25 }, () => outcome()))).success).toBe(false);
  });
});

describe("points act", () => {
  const event = { game_config: config([outcome({ label: "a", points: 1, weight: 3 }), outcome({ label: "b", points: 2, weight: 1 })]) };
  it("maps the roll onto weights", () => {
    expect(act({}, event, null, {}, () => 0).result.outcome_index).toBe(0);
    expect(act({}, event, null, {}, () => 2).result.outcome_index).toBe(0);
    expect(act({}, event, null, {}, () => 3)).toMatchObject({ pointsDelta: 2, result: { outcome_index: 1, label: "b", points: 2, jackpot: false } });
  });
  it("draws with the total weight as the bound", () => {
    let bounds;
    act({}, event, null, {}, (min, max) => { bounds = [min, max]; return 0; });
    expect(bounds).toEqual([0, 4]);
  });
});

describe("milestones", () => {
  const prizes = [
    { id: "a", title: "5", award_rule: { type: "milestone", threshold: 300 }, price_cap_minor: 500, currency: "EUR" },
    { id: "b", title: "15", award_rule: { type: "milestone", threshold: 500 }, price_cap_minor: 1500, currency: "EUR" },
    { id: "r", title: "old", award_rule: { type: "milestone", threshold: 400 }, retired_at: new Date() },
    { id: "t", title: "top", award_rule: { type: "top", rank: 1 }, price_cap_minor: 10000, currency: "EUR" },
  ];
  it("milestoneFor picks the highest reached, ignoring retired", () => {
    expect(milestoneFor(299, prizes)).toBeNull();
    expect(milestoneFor(450, prizes).id).toBe("a");
    expect(milestoneFor(500, prizes).id).toBe("b");
  });
  it("nextMilestone gives the distance", () => {
    expect(nextMilestone(100, prizes)).toMatchObject({ threshold: 300, remaining: 200 });
    expect(nextMilestone(600, prizes)).toBeNull();
  });
  it("publicView lists milestones and top prizes", () => {
    const view = publicView({ game_config: DEFAULT_EVENT_CONFIG }, prizes);
    expect(view.milestones.map((m) => m.threshold)).toEqual([300, 500]);
    expect(view.top_prizes).toEqual([{ rank: 1, prize_title: "top", cap_minor: 10000, currency: "EUR" }]);
    expect(view.outcomes).toHaveLength(2);
  });
});

describe("mechanic registry", () => {
  it("finds points by name", () => expect(getMechanic("points")).toBe(points));
  it("fails loudly on an unknown name", () => expect(() => getMechanic("quiz")).toThrow());
});
