import { describe, it, expect } from "vitest";
import {
  moscowDay,
  nextMoscowMidnight,
  outcomeAt,
  totalWeight,
  chancePercent,
  currentTier,
  nextTier,
  campaignPhase,
} from "../../src/helpers/campaigns.js";
import {
  canTransition,
  deliveryBlocker,
  canEditGame,
  TRANSITIONS,
  transition,
} from "../../src/helpers/campaign-claims.js";

const SEGMENTS = [
  { position: 0, points: 10, weight: 291 },
  { position: 1, points: 20, weight: 250 },
  { position: 2, points: 30, weight: 180 },
  { position: 3, points: 50, weight: 120 },
  { position: 4, points: 75, weight: 80 },
  { position: 5, points: 100, weight: 50 },
  { position: 6, points: 200, weight: 20 },
  { position: 7, points: 500, weight: 7 },
  { position: 8, points: 1000, weight: 2 },
];
const TIERS = [
  { threshold: 300, cap_cents: 500 },
  { threshold: 500, cap_cents: 1500 },
  { threshold: 1100, cap_cents: 3000 },
];

describe("moscowDay", () => {
  it("switches day at 21:00 UTC (00:00 MSK)", () => {
    expect(moscowDay(new Date("2026-12-16T20:59:59Z"))).toBe("2026-12-16");
    expect(moscowDay(new Date("2026-12-16T21:00:00Z"))).toBe("2026-12-17");
  });

  it("next midnight is the next 21:00 UTC", () => {
    expect(nextMoscowMidnight(new Date("2026-12-17T10:00:00Z")).toISOString()).toBe("2026-12-17T21:00:00.000Z");
    expect(nextMoscowMidnight(new Date("2026-12-17T21:30:00Z")).toISOString()).toBe("2026-12-18T21:00:00.000Z");
  });
});

describe("outcomeAt", () => {
  it("maps draw boundaries to the right outcome", () => {
    expect(outcomeAt(SEGMENTS, 0).points).toBe(10);
    expect(outcomeAt(SEGMENTS, 290).points).toBe(10);
    expect(outcomeAt(SEGMENTS, 291).points).toBe(20);
    expect(outcomeAt(SEGMENTS, 990).points).toBe(200);
    expect(outcomeAt(SEGMENTS, 991).points).toBe(500);
    expect(outcomeAt(SEGMENTS, 997).points).toBe(500);
    expect(outcomeAt(SEGMENTS, 998).points).toBe(1000);
    expect(outcomeAt(SEGMENTS, 999).points).toBe(1000);
  });

  it("rejects draws outside the total weight", () => {
    expect(() => outcomeAt(SEGMENTS, 1000)).toThrow(RangeError);
  });

  it("agreed weights sum to 1000 and publish the agreed odds (FR-012)", () => {
    expect(totalWeight(SEGMENTS)).toBe(1000);
    expect(SEGMENTS.map((s) => chancePercent(s, SEGMENTS))).toEqual([29.1, 25, 18, 12, 8, 5, 2, 0.7, 0.2]);
  });
});

describe("tiers", () => {
  it.each([
    [299, null],
    [300, 300],
    [499, 300],
    [500, 500],
    [1099, 500],
    [1100, 1100],
  ])("%i points → tier %s", (points, threshold) => {
    expect(currentTier(points, TIERS)?.threshold ?? null).toBe(threshold);
  });

  it("next tier is the first threshold above the points", () => {
    expect(nextTier(450, TIERS).threshold).toBe(500);
    expect(nextTier(1100, TIERS)).toBeNull();
  });
});

describe("campaignPhase", () => {
  const campaign = {
    play_starts_at: new Date("2026-12-16T21:00:00Z"),
    play_ends_at: new Date("2027-01-02T21:00:00Z"),
    sale_ends_at: new Date("2027-01-04T18:00:00Z"),
  };
  it("walks through the phases", () => {
    expect(campaignPhase(campaign, new Date("2026-12-16T20:00:00Z"))).toBe("before");
    expect(campaignPhase(campaign, new Date("2026-12-20T12:00:00Z"))).toBe("playing");
    expect(campaignPhase(campaign, new Date("2027-01-03T12:00:00Z"))).toBe("locked");
    expect(campaignPhase(campaign, new Date("2027-01-04T18:00:00Z"))).toBe("closed");
  });
});

describe("claim transitions", () => {
  const legal = [
    ["open", "lock"],
    ["locked", "deliver"],
    ["open", "sendBack"],
    ["locked", "sendBack"],
    ["sent_back", "repick"],
    ["open", "forfeit"],
    ["locked", "forfeit"],
    ["sent_back", "forfeit"],
  ];
  it.each(legal)("%s → %s is allowed", (status, action) => {
    expect(canTransition(status, action)).toBe(true);
  });

  const statuses = ["open", "locked", "sent_back", "delivered", "forfeited"];
  const illegal = statuses
    .flatMap((s) => Object.keys(TRANSITIONS).map((a) => [s, a]))
    .filter(([s, a]) => !legal.some(([ls, la]) => ls === s && la === a));
  it.each(illegal)("%s → %s is refused", (status, action) => {
    expect(canTransition(status, action)).toBe(false);
  });

  it("a re-pick returns to locked once the lock gave the claim a tier, otherwise to open", async () => {
    const claims = new Map([["a", { id: "a", status: "sent_back", tier_id: "t1" }], ["b", { id: "b", status: "sent_back", tier_id: null }]]);
    const tx = {
      campaignClaim: {
        updateMany: async ({ where, data }) => {
          const c = claims.get(where.id);
          if (c.status !== where.status) return { count: 0 };
          Object.assign(c, data);
          return { count: 1 };
        },
        findUnique: async ({ where }) => claims.get(where.id),
      },
    };
    expect((await transition(tx, { ...claims.get("a") }, "repick")).status).toBe("locked");
    expect((await transition(tx, { ...claims.get("b") }, "repick")).status).toBe("open");
  });

  it("delivered and forfeited are final", () => {
    for (const action of Object.keys(TRANSITIONS)) {
      expect(canTransition("delivered", action)).toBe(false);
      expect(canTransition("forfeited", action)).toBe(false);
    }
  });
});

describe("deliveryBlocker", () => {
  const small = TIERS[0];
  const large = TIERS[2];
  it("refuses a banned owner even when everything else is ready", () => {
    const claim = { steam_app_id: 1, profile_checked_at: new Date(), is_grand_prize: false };
    expect(deliveryBlocker(claim, { tier: small, ownerBanned: true })).toMatch(/заблокирован/);
  });
  it("needs a game", () => {
    expect(deliveryBlocker({ steam_app_id: null }, { tier: small, ownerBanned: false })).toMatch(/Игра/);
  });
  it("needs the profile check for 30 € and the grand prize only", () => {
    const claim = { steam_app_id: 1, profile_checked_at: null, is_grand_prize: false };
    expect(deliveryBlocker(claim, { tier: small, ownerBanned: false })).toBeNull();
    expect(deliveryBlocker(claim, { tier: large, ownerBanned: false })).toMatch(/провер/);
    expect(deliveryBlocker({ ...claim, is_grand_prize: true }, { tier: small, ownerBanned: false })).toMatch(/провер/);
  });
});

describe("canEditGame", () => {
  const campaign = {
    lock_at: new Date("2027-01-02T21:00:00Z"),
    choice_deadline_at: new Date("2027-01-03T09:00:00Z"),
    repick_deadline_at: new Date("2027-01-04T15:00:00Z"),
    locked_at: null,
  };
  const before = new Date("2026-12-30T10:00:00Z");
  const afterLock = new Date("2027-01-03T08:00:00Z");
  const afterChoice = new Date("2027-01-03T10:00:00Z");
  const afterRepick = new Date("2027-01-04T16:00:00Z");

  it("creating or editing an open claim stops at the lock", () => {
    expect(canEditGame(null, campaign, before)).toBe(true);
    expect(canEditGame(null, campaign, afterLock)).toBe(false);
    expect(canEditGame({ status: "open" }, campaign, before)).toBe(true);
    expect(canEditGame({ status: "open" }, { ...campaign, locked_at: before }, before)).toBe(false);
    expect(canEditGame({ status: "open" }, campaign, afterLock)).toBe(false);
  });
  it("a locked claim is editable until the choice deadline", () => {
    expect(canEditGame({ status: "locked" }, campaign, afterLock)).toBe(true);
    expect(canEditGame({ status: "locked" }, campaign, afterChoice)).toBe(false);
  });
  it("a sent-back claim is editable until the re-pick deadline", () => {
    expect(canEditGame({ status: "sent_back" }, campaign, afterChoice)).toBe(true);
    expect(canEditGame({ status: "sent_back" }, campaign, afterRepick)).toBe(false);
  });
  it("final claims are never editable", () => {
    expect(canEditGame({ status: "delivered" }, campaign, before)).toBe(false);
    expect(canEditGame({ status: "forfeited" }, campaign, before)).toBe(false);
  });
});
