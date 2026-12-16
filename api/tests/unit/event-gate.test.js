import { describe, it, expect } from "vitest";
import { getPhase, validateEventDates, validateReadiness, validateAfterStart, freezeConfig, STOP_NOW_TOLERANCE_MS } from "../../src/events/gate.js";
import { getMechanic } from "../../src/events/mechanics/index.js";
import { DEFAULT_EVENT_CONFIG } from "../fixtures/index.js";

const T = (iso) => new Date(iso);
const base = {
  starts_at: T("2027-01-03T00:00:00Z"),
  ends_at: T("2027-01-10T00:00:00Z"),
  claim_ends_at: T("2027-01-11T00:00:00Z"),
  awards_fixed_at: T("2027-01-10T00:01:00Z"),
  open_awards: 0,
};
const at = (d, delta = 0) => new Date(d.getTime() + delta);

describe("getPhase", () => {
  const cases = [
    ["draft before the start", at(base.starts_at, -1), "draft"],
    ["active starts at starts_at", base.starts_at, "active"],
    ["active until the end", at(base.ends_at, -1), "active"],
    ["claiming starts at ends_at", base.ends_at, "claiming"],
    ["claiming until claim_ends_at", at(base.claim_ends_at, -1), "claiming"],
    ["hidden from claim_ends_at once every award is final", base.claim_ends_at, "hidden"],
  ];
  for (const [name, now, phase] of cases) {
    it(name, () => expect(getPhase(base, now)).toBe(phase));
  }

  it("a row without a start is a draft forever", () => {
    expect(getPhase({ ...base, starts_at: null }, T("2099-01-01T00:00:00Z"))).toBe("draft");
  });

  it("delivering after claim_ends_at while an award is still open", () => {
    expect(getPhase({ ...base, open_awards: 2 }, base.claim_ends_at)).toBe("delivering");
  });
  it("delivering after claim_ends_at while the awards are not fixed yet, even with none open", () => {
    expect(getPhase({ ...base, awards_fixed_at: null }, at(base.claim_ends_at, 86_400_000))).toBe("delivering");
  });
  it("an event with no awards is hidden once fixed", () => {
    expect(getPhase({ ...base, open_awards: undefined }, base.claim_ends_at)).toBe("hidden");
  });

  it("has no announcement, registration, fulfilment or results phase", () => {
    const phases = new Set();
    for (const event of [base, { ...base, open_awards: 1 }]) {
      for (let t = base.starts_at.getTime() - 86_400_000; t < base.claim_ends_at.getTime() + 86_400_000; t += 3_600_000) {
        phases.add(getPhase(event, new Date(t)));
      }
    }
    expect([...phases].sort()).toEqual(["active", "claiming", "delivering", "draft", "hidden"]);
  });
});

describe("validateEventDates", () => {
  it("accepts dates in order", () => expect(validateEventDates(base)).toEqual([]));
  it("refuses ends_at before or at starts_at", () => {
    const errors = validateEventDates({ ...base, ends_at: base.starts_at });
    expect(errors.map((e) => e.field)).toContain("ends_at");
    expect(errors[0].message).toMatch(/Конец/);
  });
  it("refuses claim_ends_at at ends_at", () => {
    expect(validateEventDates({ ...base, claim_ends_at: base.ends_at }).map((e) => e.field)).toContain("claim_ends_at");
  });
  it("ignores missing dates", () => expect(validateEventDates({ starts_at: base.starts_at })).toEqual([]));
});

describe("validateReadiness", () => {
  const event = {
    ...base,
    mechanic: "points",
    game_config: DEFAULT_EVENT_CONFIG,
    eligibility: { min_shouts: 1 },
    gifting_profile_url: "https://steamcommunity.com/id/vopley",
  };
  const fields = (e) => validateReadiness(e).map((x) => x.field);

  it("accepts a complete event", () => expect(validateReadiness(event)).toEqual([]));
  it("lets a draft without a start be incomplete", () => {
    expect(validateReadiness({ starts_at: null, mechanic: "points", game_config: {}, eligibility: { registered_before: null } })).toEqual([]);
  });
  it("with a start, requires the end and «Выбрать игру до»", () => {
    const errors = validateReadiness({ ...event, ends_at: null, claim_ends_at: null });
    expect(errors.map((e) => e.field)).toEqual(expect.arrayContaining(["ends_at", "claim_ends_at"]));
    expect(errors.find((e) => e.field === "claim_ends_at").message).toMatch(/Выбрать игру до/);
  });
  it("requires at least one reward", () => {
    expect(fields({ ...event, game_config: { ...DEFAULT_EVENT_CONFIG, rewards: [] } })).toContain("game_config");
  });
  it("always requires the gifting link", () => {
    expect(fields({ ...event, gifting_profile_url: null })).toContain("gifting_profile_url");
  });
  it("refuses an eligibility condition left null", () => {
    const errors = validateReadiness({ ...event, eligibility: { registered_before: null, min_shouts: 1 } });
    expect(errors.find((e) => e.field === "eligibility.registered_before").message).toMatch(/Зарегистрирован до/);
  });
  it("refuses bad rules", () => {
    expect(fields({ ...event, game_config: { ...DEFAULT_EVENT_CONFIG, source: { type: "weighted_draw", outcomes: [] } } })).toContain("game_config");
  });
});

describe("validateAfterStart", () => {
  const now = at(base.starts_at, 3_600_000);
  const before = { ...base, slug: "winter", mechanic: "points" };

  it("allows anything before the start", () => {
    expect(validateAfterStart(before, { starts_at: at(base.starts_at, 1000) }, at(base.starts_at, -1)).errors).toEqual([]);
  });
  it("locks a date that has passed", () => {
    expect(validateAfterStart(before, { starts_at: at(base.starts_at, 1000) }, now).errors.map((e) => e.field)).toEqual(["starts_at"]);
  });
  it("lets a future date move later", () => {
    expect(validateAfterStart(before, { ends_at: at(base.ends_at, 86_400_000) }, now).errors).toEqual([]);
  });
  it("refuses a date moved into the past", () => {
    expect(validateAfterStart(before, { claim_ends_at: at(now, -3_600_000) }, now).errors.map((e) => e.field)).toEqual(["claim_ends_at"]);
  });
  it("clamps an ends_at a few minutes in the past to now (stop now)", () => {
    const { errors, dates } = validateAfterStart(before, { ends_at: at(now, -60_000) }, now);
    expect(errors).toEqual([]);
    expect(dates.ends_at).toEqual(now);
  });
  it("refuses an ends_at further in the past than the tolerance", () => {
    expect(validateAfterStart(before, { ends_at: at(now, -STOP_NOW_TOLERANCE_MS - 1000) }, now).errors.map((e) => e.field)).toEqual(["ends_at"]);
  });
  it("freezes the slug", () => {
    expect(validateAfterStart(before, { slug: "other" }, now).errors.map((e) => e.field)).toEqual(["slug"]);
  });
});

describe("freezeConfig (after the start)", () => {
  const points = getMechanic("points");
  it("lets the top list size change and keeps the rest as stored", () => {
    expect(freezeConfig(points, DEFAULT_EVENT_CONFIG, { ...DEFAULT_EVENT_CONFIG, top_list_size: 3 })).toEqual({ config: { ...DEFAULT_EVENT_CONFIG, top_list_size: 3 } });
  });
  it("refuses any other change, rewards included", () => {
    const rewards = [{ ...DEFAULT_EVENT_CONFIG.rewards[0], cap_minor: 9999 }];
    expect(freezeConfig(points, DEFAULT_EVENT_CONFIG, { ...DEFAULT_EVENT_CONFIG, rewards }).error).toMatch(/правила менять нельзя/);
    expect(freezeConfig(points, DEFAULT_EVENT_CONFIG, { ...DEFAULT_EVENT_CONFIG, allowance: { per_period: 5, period: "calendar_day" } }).error).toBeTruthy();
  });
  it("ignores key order from jsonb", () => {
    const reordered = Object.fromEntries(Object.entries(DEFAULT_EVENT_CONFIG).reverse());
    expect(freezeConfig(points, DEFAULT_EVENT_CONFIG, reordered).error).toBeUndefined();
  });
});
