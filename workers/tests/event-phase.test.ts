import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { prisma, cleanEvents, user, endedEvent, prize, participant } from "./event-db.js";
import { runEventPhase, fixAwards } from "../src/jobs/event-phase.js";
import { SYSTEM_USER_ID } from "../src/helpers/system-user.js";

const awardsOf = (eventId: string) => prisma.eventAward.findMany({ where: { event_id: eventId }, include: { prize: true } });

describe("event-phase: fixing awards", () => {
  beforeEach(cleanEvents);
  afterAll(async () => {
    await cleanEvents();
    await prisma.$disconnect();
  });

  it("gives the highest milestone only, and the top place replaces the milestone", async () => {
    const e = await endedEvent();
    const m300 = await prize(e.id, { threshold: 300 });
    const m500 = await prize(e.id, { threshold: 500, cap: 1500 });
    const top = await prize(e.id, { rank: 1, cap: 10000 });
    const a = await user();
    const b = await user();
    const c = await user();
    await participant(e.id, a.id, { points: 1200 });
    await participant(e.id, b.id, { points: 600 });
    await participant(e.id, c.id, { points: 350 });
    await runEventPhase(prisma);
    const awards = await awardsOf(e.id);
    const byUser = new Map(awards.map((x) => [x.user_id, x.prize_id]));
    expect(awards).toHaveLength(3);
    expect(byUser.get(a.id)).toBe(top.id);
    expect(byUser.get(b.id)).toBe(m500.id);
    expect(byUser.get(c.id)).toBe(m300.id);
  });

  it("breaks ties by the earlier reached_points_at", async () => {
    const e = await endedEvent();
    const top = await prize(e.id, { rank: 1 });
    const early = await user();
    const late = await user();
    await participant(e.id, late.id, { points: 500, reachedAt: new Date(Date.now() - 1000) });
    await participant(e.id, early.id, { points: 500, reachedAt: new Date(Date.now() - 5000) });
    await runEventPhase(prisma);
    const [award] = await awardsOf(e.id);
    expect(award.prize_id).toBe(top.id);
    expect(award.user_id).toBe(early.id);
  });

  it("ineligible and banned participants get nothing; the top moves to the next eligible", async () => {
    const e = await endedEvent({ eligibility: { min_shouts: 1, registered_before: new Date(Date.now() - 50 * 3_600_000).toISOString() } });
    await prize(e.id, { threshold: 100 });
    const top = await prize(e.id, { rank: 1 });
    const banned = await user({ is_banned: 1 });
    const tooNew = await user({ created_at: new Date() });
    const noShouts = await user();
    const ok = await user();
    for (const u of [banned, tooNew, ok]) await prisma.shout.create({ data: { user_id: u.id, content: "x" } });
    await participant(e.id, banned.id, { points: 900 });
    await participant(e.id, tooNew.id, { points: 800 });
    await participant(e.id, noShouts.id, { points: 600 });
    await participant(e.id, ok.id, { points: 200 });
    await runEventPhase(prisma);
    const awards = await awardsOf(e.id);
    expect(awards).toHaveLength(1);
    expect(awards[0]).toMatchObject({ user_id: ok.id, prize_id: top.id });
  });

  it("every award starts awaiting a choice, copies the target and notifies from the system account with a payload", async () => {
    const e = await endedEvent();
    await prize(e.id, { threshold: 300, cap: 500 });
    const a = await user();
    const pa = await participant(e.id, a.id, { points: 300 });
    await runEventPhase(prisma);
    const award = await prisma.eventAward.findFirstOrThrow({ where: { user_id: a.id } });
    expect(award.status).toBe("pending_choice");
    expect(award.choice).toBeNull();
    expect(award.target).toEqual(pa.kind_data);
    const notes = await prisma.notification.findMany({ where: { type: "event_award_pending" } });
    expect(notes).toHaveLength(1);
    expect(notes[0].actor_id).toBe(SYSTEM_USER_ID);
    expect(notes[0].payload).toEqual({ event_award_id: award.id });
  });

  it("a stock of 1 gives exactly one award; the next participant falls to the lower milestone with stock", async () => {
    const e = await endedEvent();
    const low = await prize(e.id, { threshold: 300, cap: 500 });
    const high = await prize(e.id, { threshold: 500, cap: 1500, quantity: 1 });
    const a = await user();
    const b = await user();
    await participant(e.id, a.id, { points: 600, reachedAt: new Date(Date.now() - 9000) });
    await participant(e.id, b.id, { points: 600, reachedAt: new Date(Date.now() - 1000) });
    await runEventPhase(prisma);
    const awards = await awardsOf(e.id);
    expect(awards.find((x) => x.user_id === a.id)?.prize_id).toBe(high.id);
    expect(awards.find((x) => x.user_id === b.id)?.prize_id).toBe(low.id);
    expect((await prisma.eventPrize.findUniqueOrThrow({ where: { id: high.id } })).remaining).toBe(0);
  });

  it("running twice changes nothing; two parallel runs give one set of awards and never exceed stock", async () => {
    const e = await endedEvent();
    await prize(e.id, { threshold: 100, quantity: 2 });
    for (let i = 0; i < 4; i++) await participant(e.id, (await user()).id, { points: 100 + i });
    await Promise.all([fixAwards(prisma, e.id), fixAwards(prisma, e.id), runEventPhase(prisma)]);
    await runEventPhase(prisma);
    expect(await prisma.eventAward.count({ where: { event_id: e.id } })).toBe(2);
    expect(await prisma.notification.count()).toBe(2);
  });

  it("waits for an action still holding the shared lock at ends_at, and counts its points", async () => {
    const e = await endedEvent();
    const m = await prize(e.id, { threshold: 300 });
    const a = await user();
    const p = await participant(e.id, a.id, { points: 250 });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockTaken = new Promise<void>((r) => (locked = r));
    const action = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`evfix:${e.id}`}, 0))`;
      locked();
      await held;
      await tx.eventParticipant.update({ where: { id: p.id }, data: { points: { increment: 50 } } });
    }, { timeout: 20_000 });
    await lockTaken;
    const fixing = fixAwards(prisma, e.id);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.eventAward.count({ where: { event_id: e.id } })).toBe(0);
    release();
    await action;
    await fixing;
    const [award] = await awardsOf(e.id);
    expect(award.prize_id).toBe(m.id);
  });

  it("skips drafts without a start and still-active events", async () => {
    const t = Date.now();
    const draft = await endedEvent({ starts_at: null });
    const active = await endedEvent({ ends_at: new Date(t + 3_600_000), claim_ends_at: new Date(t + 7_200_000) });
    for (const e of [draft, active]) {
      await prize(e.id, { threshold: 1 });
      await participant(e.id, (await user()).id, { points: 10 });
    }
    await runEventPhase(prisma);
    expect(await prisma.eventAward.count()).toBe(0);
  });
});

describe("event-phase: forfeit at «Получить приз до»", () => {
  beforeEach(cleanEvents);

  it("forfeits every live award once, returns the stock, sends nothing", async () => {
    const t = Date.now();
    const e = await endedEvent({ ends_at: new Date(t - 60_000), claim_ends_at: new Date(t - 10_000), awards_fixed_at: new Date(t - 50_000) });
    const pz = await prize(e.id, { threshold: 1, quantity: 10 });
    await prisma.eventPrize.update({ where: { id: pz.id }, data: { remaining: 5 } });
    const statuses = ["pending_choice", "chosen", "rejected", "delivered", "forfeited"];
    for (const status of statuses) {
      const u = await user();
      await prisma.eventAward.create({ data: { event_id: e.id, user_id: u.id, prize_id: pz.id, status, forfeit_reason: status === "forfeited" ? "admin" : null } });
    }
    await runEventPhase(prisma);
    await runEventPhase(prisma);
    const awards = await prisma.eventAward.findMany({ where: { event_id: e.id } });
    expect(awards.filter((x) => x.status === "delivered")).toHaveLength(1);
    expect(awards.filter((x) => x.forfeit_reason === "claim_expired")).toHaveLength(3);
    expect(awards.filter((x) => x.forfeit_reason === "admin")).toHaveLength(1);
    expect(await prisma.notification.count()).toBe(0);
    expect((await prisma.eventPrize.findUniqueOrThrow({ where: { id: pz.id } })).remaining).toBe(8);
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).unclaimed_forfeited_at).not.toBeNull();
  });
});
