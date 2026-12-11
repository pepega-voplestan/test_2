import { describe, it, expect, vi, beforeEach } from "vitest";
import { Prisma } from "@prisma/client";

vi.mock("../src/db.js", () => ({ prisma: {} }));
vi.mock("../src/redis.js", () => ({ redisConnection: {} }));
vi.mock("../src/helpers/campaign-mail.js", () => ({ sendCampaignAdminAlert: vi.fn().mockResolvedValue(true) }));

import {
  dueSteps,
  dueMails,
  planLock,
  findTimingPairs,
  runLock,
  runClose,
  sendOnce,
  tick,
  alertStepFailure,
  WheelStepError,
  LOCK_GRACE_MS,
  type TickCampaign,
  type Tier,
  type Standing,
} from "../src/jobs/campaign-tick.js";
import { sendCampaignAdminAlert } from "../src/helpers/campaign-mail.js";
import { SYSTEM_USER_ID } from "../src/helpers/system-user.js";

const H = 3600_000;
const D = 24 * H;
const LOCK = new Date("2027-01-02T21:00:00Z");

function makeCampaign(over: Partial<TickCampaign> = {}): TickCampaign {
  return {
    id: "ev1",
    play_starts_at: new Date(LOCK.getTime() - 17 * D),
    play_ends_at: LOCK,
    lock_at: LOCK,
    choice_deadline_at: new Date(LOCK.getTime() + 12 * H),
    sale_ends_at: new Date(LOCK.getTime() + 45 * H),
    account_cutoff_at: new Date("2026-11-30T21:00:00Z"),
    grand_prize_cap_cents: 10000,
    locked_at: null,
    closed_at: null,
    ...over,
  };
}

const TIERS: Tier[] = [
  { id: "t5", threshold: 300, cap_cents: 500 },
  { id: "t15", threshold: 500, cap_cents: 1500 },
  { id: "t30", threshold: 1100, cap_cents: 3000 },
];

const standing = (userId: string, points: number, lastSpinAt = "2027-01-01T10:00:00Z", eligible = true): Standing => ({
  userId,
  points,
  lastSpinAt: new Date(lastSpinAt),
  steamUrl: `https://steamcommunity.com/profiles/${userId}`,
  eligible,
});

/* ───────────────────────────── in-memory database ───────────────────────────── */

function uniqueError() {
  return new Prisma.PrismaClientKnownRequestError("Unique constraint failed", { code: "P2002", clientVersion: "test" });
}

function fakeDb(init: {
  campaign: TickCampaign;
  spins?: { user_id: string; points: number; created_at: Date }[];
  users?: { id: string; is_banned: number; created_at: Date }[];
  participants?: { user_id: string; steam_url: string }[];
  shouts?: { user_id: string; is_deleted: number; created_at: Date }[];
  claims?: { id: string; user_id: string; status: string; steam_app_id: number | null }[];
}) {
  const state = {
    campaign: { ...init.campaign },
    claims: (init.claims ?? []).map((c) => ({ tier_id: null, is_grand_prize: false, steam_url: null, ...c })) as any[],
    notifications: [] as any[],
    audit: [] as any[],
    mail: [] as any[],
  };
  const db: any = {
    $transaction: (fn: (tx: any) => unknown) => fn(db),
    campaign: {
      updateMany: async ({ where, data }: any) => {
        const field = "locked_at" in where ? "locked_at" : "closed_at";
        if ((state.campaign as any)[field] !== null) return { count: 0 };
        Object.assign(state.campaign, data);
        return { count: 1 };
      },
      findMany: async () => [{ ...state.campaign, tiers: TIERS }].filter((e) => e.closed_at === null),
    },
    campaignPlay: {
      groupBy: async () => {
        const by = new Map<string, { points: number; max: Date }>();
        for (const s of init.spins ?? []) {
          const cur = by.get(s.user_id) ?? { points: 0, max: new Date(0) };
          by.set(s.user_id, { points: cur.points + s.points, max: s.created_at > cur.max ? s.created_at : cur.max });
        }
        return [...by].map(([user_id, v]) => ({ user_id, _sum: { points: v.points }, _max: { created_at: v.max } }));
      },
      findMany: async () => [],
      count: async () => 0,
    },
    user: {
      findMany: async ({ where }: any) => (init.users ?? []).filter((u) => where.id.in.includes(u.id)).map((u) => ({ ...u, username: u.id })),
      findUnique: async ({ where }: any) => ({ username: where.id }),
    },
    campaignParticipant: { findMany: async () => init.participants ?? [] },
    shout: {
      findMany: async ({ where }: any) =>
        (init.shouts ?? []).filter((s) => s.is_deleted === 0 && s.created_at < where.created_at.lt),
    },
    campaignClaim: {
      findMany: async () => state.claims.map((c) => ({ ...c, tier: TIERS.find((t) => t.id === c.tier_id) ?? null })),
      updateMany: async ({ where, data }: any) => {
        let count = 0;
        for (const c of state.claims) {
          const statusOk = where.status?.in ? where.status.in.includes(c.status) : where.status ? c.status === where.status : true;
          if ((where.id === undefined || c.id === where.id) && statusOk) {
            Object.assign(c, data);
            count++;
          }
        }
        return { count };
      },
      create: async ({ data }: any) => {
        state.claims.push({ id: `c${state.claims.length + 1}`, steam_app_id: null, ...data });
      },
    },
    notification: { create: async ({ data }: any) => state.notifications.push(data) },
    campaignAuditLog: { create: async ({ data }: any) => state.audit.push(data) },
    campaignFlag: { create: async () => ({ id: "f1" }), findMany: async () => [] },
    campaignMailLog: {
      findUnique: async ({ where }: any) => {
        const k = where.campaign_id_kind_key;
        return state.mail.find((m) => m.campaign_id === k.campaign_id && m.kind === k.kind && m.key === k.key) ?? null;
      },
      create: async ({ data }: any) => {
        if (state.mail.some((m) => m.campaign_id === data.campaign_id && m.kind === data.kind && m.key === data.key)) throw uniqueError();
        const row = { id: `m${state.mail.length + 1}`, ok: true, ...data };
        state.mail.push(row);
        return row;
      },
      update: async ({ where, data }: any) => Object.assign(state.mail.find((m) => m.id === where.id), data),
    },
  };
  return { db, state };
}

const OLD = new Date("2026-10-01T00:00:00Z");
function population() {
  const users = ["alice", "bob", "carol", "dave", "eve"].map((id) => ({ id, is_banned: 0, created_at: OLD }));
  users.find((u) => u.id === "eve")!.is_banned = 1;
  return {
    users,
    participants: users.map((u) => ({ user_id: u.id, steam_url: `https://steamcommunity.com/profiles/${u.id}` })),
    shouts: users.filter((u) => u.id !== "dave").map((u) => ({ user_id: u.id, is_deleted: 0, created_at: OLD })),
    spins: [
      { user_id: "alice", points: 520, created_at: new Date("2027-01-01T10:00:00Z") },
      { user_id: "bob", points: 1200, created_at: new Date("2027-01-01T11:00:00Z") },
      { user_id: "carol", points: 250, created_at: new Date("2027-01-01T12:00:00Z") },
      { user_id: "dave", points: 900, created_at: new Date("2027-01-01T13:00:00Z") },
      { user_id: "eve", points: 5000, created_at: new Date("2027-01-01T14:00:00Z") },
    ],
  };
}

beforeEach(() => vi.clearAllMocks());

/* ───────────────────────────────── tests ───────────────────────────────── */

describe("dueSteps", () => {
  it("locks only after the 2-minute grace, once", () => {
    const ev = makeCampaign();
    expect(dueSteps(ev, new Date(LOCK.getTime() + 30_000)).lock).toBe(false);
    expect(dueSteps(ev, new Date(LOCK.getTime() + LOCK_GRACE_MS)).lock).toBe(true);
    expect(dueSteps({ ...ev, locked_at: LOCK }, new Date(LOCK.getTime() + D)).lock).toBe(false);
  });
  it("closes at sale end", () => {
    const ev = makeCampaign();
    expect(dueSteps(ev, new Date(ev.sale_ends_at.getTime() - 1)).close).toBe(false);
    expect(dueSteps(ev, ev.sale_ends_at).close).toBe(true);
  });
});

describe("dueMails", () => {
  const ev = makeCampaign();
  it("digest once per Moscow day after 10:00 during spinning", () => {
    expect(dueMails(ev, new Date("2026-12-20T06:59:00Z"), null)).toEqual([]);
    expect(dueMails(ev, new Date("2026-12-20T07:00:00Z"), null)).toEqual([{ kind: "digest", key: "2026-12-20" }]);
  });
  it("lock, deadline and three-hours mails follow the lock", () => {
    const afterLock = new Date(LOCK.getTime() + H);
    expect(dueMails(ev, afterLock, afterLock).map((m) => m.kind)).toEqual(["locked"]);
    const afterChoice = new Date(ev.choice_deadline_at.getTime() + H);
    expect(dueMails(ev, afterChoice, afterLock).map((m) => m.kind)).toEqual(["locked", "deadline"]);
    const nearEnd = new Date(ev.sale_ends_at.getTime() - 2 * H);
    expect(dueMails(ev, nearEnd, afterLock).map((m) => m.kind)).toEqual(["locked", "deadline", "three_hours"]);
  });
});

describe("planLock (US2 tiers, US5 grand prize)", () => {
  it("tiers by points, none below 300, ineligible excluded", () => {
    const plan = planLock([standing("a", 520), standing("b", 299), standing("c", 1200), standing("d", 900, undefined, false)], TIERS);
    expect(plan.map((p) => [p.userId, p.tierId])).toEqual([["c", "t30"], ["a", "t15"]]);
  });
  it("grand prize goes to the top eligible user; a tie to the earlier latest spin", () => {
    const plan = planLock(
      [standing("late", 900, "2027-01-02T10:00:00Z"), standing("early", 900, "2027-01-01T10:00:00Z"), standing("banned", 9000, undefined, false)],
      TIERS
    );
    expect(plan.filter((p) => p.isGrandPrize).map((p) => p.userId)).toEqual(["early"]);
  });
});

describe("runLock / runClose", () => {
  it("locks eligible claims at the right tier, notifies only users without a game, and is idempotent", async () => {
    const pop = population();
    const { db, state } = fakeDb({
      campaign: makeCampaign(),
      ...pop,
      claims: [{ id: "c-alice", user_id: "alice", status: "open", steam_app_id: 1145360 }],
    });
    const now = new Date(LOCK.getTime() + 5 * 60_000);
    expect(await runLock(db, state.campaign, TIERS, now)).toBe(true);

    const byUser = Object.fromEntries(state.claims.map((c) => [c.user_id, c]));
    expect(Object.keys(byUser).sort()).toEqual(["alice", "bob"]); // carol < 300, dave no shout, eve banned
    expect(byUser.alice).toMatchObject({ status: "locked", tier_id: "t15", is_grand_prize: false });
    expect(byUser.bob).toMatchObject({ status: "locked", tier_id: "t30", is_grand_prize: true, steam_url: "https://steamcommunity.com/profiles/bob" });
    expect(state.notifications).toEqual([{ user_id: "bob", actor_id: SYSTEM_USER_ID, type: "campaign_claim_pick_game" }]);

    const snapshot = JSON.stringify(state.claims);
    expect(await runLock(db, state.campaign, TIERS, new Date(now.getTime() + 5 * 60_000))).toBe(false);
    expect(JSON.stringify(state.claims)).toBe(snapshot);
    expect(state.notifications).toHaveLength(1);
  });

  it("a claim sent back before the lock keeps waiting for a game but gets its tier", async () => {
    const pop = population();
    const { db, state } = fakeDb({
      campaign: makeCampaign(),
      ...pop,
      claims: [{ id: "c-bob", user_id: "bob", status: "sent_back", steam_app_id: 10 }],
    });
    await runLock(db, state.campaign, TIERS, new Date(LOCK.getTime() + 5 * 60_000));
    const bob = state.claims.find((c) => c.user_id === "bob");
    expect(bob).toMatchObject({ status: "sent_back", tier_id: "t30", is_grand_prize: true });
  });

  it("close forfeits non-final claims, keeps delivered, and a second run is a no-op", async () => {
    const { db, state } = fakeDb({
      campaign: makeCampaign({ locked_at: LOCK }),
      claims: [
        { id: "1", user_id: "a", status: "open", steam_app_id: null },
        { id: "2", user_id: "b", status: "locked", steam_app_id: 1 },
        { id: "3", user_id: "c", status: "sent_back", steam_app_id: 1 },
        { id: "4", user_id: "d", status: "delivered", steam_app_id: 1 },
      ],
    });
    expect(await runClose(db, state.campaign, state.campaign.sale_ends_at)).toBe(true);
    expect(state.claims.map((c) => c.status)).toEqual(["forfeited", "forfeited", "forfeited", "delivered"]);
    expect(await runClose(db, state.campaign, state.campaign.sale_ends_at)).toBe(false);
    expect(state.audit.filter((a) => a.action === "close")).toHaveLength(1);
  });
});

describe("scheduled admin mails (US6)", () => {
  it("sendOnce sends a kind/key once and records failures without throwing", async () => {
    const { db, state } = fakeDb({ campaign: makeCampaign() });
    const send = vi.fn().mockResolvedValue(false);
    expect(await sendOnce(db, "ev1", "deadline", "once", send)).toBe(true);
    expect(await sendOnce(db, "ev1", "deadline", "once", send)).toBe(false);
    expect(send).toHaveBeenCalledTimes(1);
    expect(state.mail[0]).toMatchObject({ kind: "deadline", ok: false });
  });

  it("two ticks after the lock and deadline send each summary once", async () => {
    const pop = population();
    const { db } = fakeDb({ campaign: makeCampaign(), ...pop });
    const now = new Date(makeCampaign().choice_deadline_at.getTime() + H);
    await tick(db, now);
    await tick(db, new Date(now.getTime() + 5 * 60_000));
    const titles = vi.mocked(sendCampaignAdminAlert).mock.calls.map(([t]) => t);
    expect(titles.filter((t) => t === "Уровни зафиксированы")).toHaveLength(1);
    expect(titles.filter((t) => t.startsWith("Дедлайн выбора"))).toHaveLength(1);
  });

  it("a failed lock step alerts once after the final attempt, in Russian", async () => {
    const { db } = fakeDb({ campaign: makeCampaign() });
    const err = new WheelStepError("lock", new Error("boom"));
    const job = (attemptsMade: number) => ({ attemptsMade, opts: { attempts: 3 } }) as any;
    await alertStepFailure(db, job(2), err);
    expect(sendCampaignAdminAlert).not.toHaveBeenCalled();
    await alertStepFailure(db, job(3), err);
    await alertStepFailure(db, job(3), err);
    expect(vi.mocked(sendCampaignAdminAlert).mock.calls.map(([t]) => t)).toEqual(["Сбой шага блокировки"]);
  });
});

describe("findTimingPairs (US4)", () => {
  const at = (day: number, hhmm: string) => new Date(`2026-12-${String(17 + day).padStart(2, "0")}T${hhmm}:15Z`);
  it("flags pairs spinning in the same minute on at least 5 days", () => {
    const spins = [];
    for (let d = 0; d < 5; d++) {
      spins.push({ userId: "a", at: at(d, "09:00") }, { userId: "b", at: at(d, "09:00") });
      spins.push({ userId: "c", at: at(d, d < 4 ? "09:00" : "10:00") });
    }
    expect(findTimingPairs(spins)).toEqual([["a", "b"]]);
  });
});
