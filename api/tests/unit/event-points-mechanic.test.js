import { describe, it, expect } from "vitest";
import points from "../../src/events/mechanics/points/index.js";
import { configSchema } from "../../src/events/mechanics/points/config.js";
import { draw, publicView } from "../../src/events/mechanics/points/service.js";
import { getMechanic } from "../../src/events/mechanics/index.js";
import { DEFAULT_EVENT_CONFIG, DEFAULT_REWARDS } from "../fixtures/index.js";

const outcome = (o) => ({ label: "x", points: 10, weight: 1, jackpot: false, ...o });
const config = (over) => ({ ...DEFAULT_EVENT_CONFIG, ...over });
const withOutcomes = (outcomes) => config({ source: { type: "weighted_draw", outcomes } });
const parse = (c) => configSchema.safeParse(c);

describe("points configSchema", () => {
  it("accepts the default rules", () => expect(parse(DEFAULT_EVENT_CONFIG).success).toBe(true));
  it("refuses negative points", () => {
    expect(parse(withOutcomes([outcome({ points: -1 }), outcome()])).success).toBe(false);
  });
  it("refuses a non-positive weight", () => {
    const r = parse(withOutcomes([outcome({ weight: 0 }), outcome()]));
    expect(r.success).toBe(false);
    expect(r.error.issues[0].message).toMatch(/Вес/);
  });
  it("accepts a 0-point outcome", () => {
    expect(parse(withOutcomes([outcome({ points: 0, label: "Мимо" }), outcome()])).success).toBe(true);
  });
  it("needs 2 to 24 outcomes", () => {
    expect(parse(withOutcomes([outcome()])).success).toBe(false);
    expect(parse(withOutcomes(Array.from({ length: 25 }, () => outcome()))).success).toBe(false);
  });
});

describe("points rewards", () => {
  const reward = (r) => ({ title: "Игра", cap_minor: 500, ...r });
  const issues = (rewards) => parse(config({ rewards })).error?.issues.map((i) => i.message) ?? [];

  it("needs at least one reward", () => expect(issues([])).toContain("Добавьте хотя бы одну награду"));
  it("each reward has exactly one of a threshold or a place", () => {
    expect(issues([reward({})])[0]).toMatch(/ровно одно/);
    expect(issues([reward({ min_points: 300, top_rank: 1 })])[0]).toMatch(/ровно одно/);
  });
  it("refuses two rewards for the same threshold", () => {
    expect(issues([reward({ min_points: 300 }), reward({ min_points: 300 })])).toContain("Награда за этот порог уже есть");
  });
  it("places run from 1 without gaps or repeats", () => {
    expect(parse(config({ rewards: [reward({ top_rank: 1 }), reward({ top_rank: 2 })] })).success).toBe(true);
    expect(issues([reward({ top_rank: 2 })])[0]).toMatch(/подряд/);
    expect(issues([reward({ top_rank: 1 }), reward({ top_rank: 1 })])[0]).toMatch(/подряд/);
  });
  it("needs a title and a positive cap", () => {
    expect(issues([reward({ min_points: 1, title: " " })])[0]).toMatch(/название/);
    expect(issues([reward({ min_points: 1, cap_minor: 0 })])[0]).toMatch(/Лимит/);
  });
  it("top_list_size is 0 to 50", () => {
    expect(parse(config({ top_list_size: 0 })).success).toBe(true);
    expect(parse(config({ top_list_size: 51 })).success).toBe(false);
  });
});

describe("points draw", () => {
  const outcomes = [outcome({ label: "a", points: 1, weight: 3 }), outcome({ label: "b", points: 2, weight: 1 })];
  it("maps the roll onto weights", () => {
    expect(draw(outcomes, () => 0)).toBe(0);
    expect(draw(outcomes, () => 2)).toBe(0);
    expect(draw(outcomes, () => 3)).toBe(1);
  });
  it("draws with the total weight as the bound", () => {
    let bounds;
    draw(outcomes, (min, max) => { bounds = [min, max]; return 0; });
    expect(bounds).toEqual([0, 4]);
  });
});

describe("points publicView", () => {
  it("lists milestones and top rewards in order", () => {
    const rewards = [...DEFAULT_REWARDS, { min_points: 100, title: "Мелочь", cap_minor: 100 }, { top_rank: 1, title: "Победитель", cap_minor: 10000 }];
    const view = publicView({ game_config: config({ rewards }) });
    expect(view.milestones.map((m) => m.min_points)).toEqual([100, 300]);
    expect(view.top_rewards).toEqual([{ top_rank: 1, title: "Победитель", cap_minor: 10000 }]);
    expect(view.outcomes).toHaveLength(2);
    expect(view.currency).toBe("EUR");
  });
});

describe("mechanic registry", () => {
  it("finds points by name", () => expect(getMechanic("points")).toBe(points));
  it("fails loudly on an unknown name", () => expect(() => getMechanic("quiz")).toThrow());
  it("points implements the mechanic interface", () => {
    for (const key of ["title", "configSchema", "editableAfterStart", "adminForm", "adminResources", "onJoin", "router", "publicView", "pageState", "computeAwards"]) {
      expect(points[key], key).toBeDefined();
    }
    expect(points.editableAfterStart).toEqual(["top_list_size"]);
  });
});
