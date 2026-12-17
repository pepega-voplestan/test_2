import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { prisma, cleanEvents, user, endedEvent, participant } from "./event-db.js";
import { runEventPhase, fixAwards } from "../src/jobs/event-phase.js";
import { SYSTEM_USER_ID } from "../src/helpers/system-user.js";

const awardsOf = (eventId: string) => prisma.eventAward.findMany({ where: { event_id: eventId } });
const titleOf = (award: { reward: unknown }) => (award.reward as { title: string }).title;

const REWARDS = [
  { min_points: 300, title: "Игра до 5 €", cap_minor: 500 },
  { min_points: 500, title: "Игра до 15 €", cap_minor: 1500 },
  { top_rank: 1, title: "Победитель", cap_minor: 10000 },
];

describe("event-phase: fixing awards", () => {
  beforeEach(cleanEvents);
  afterAll(async () => {
    await cleanEvents();
    await prisma.$disconnect();
  });

  it("copies each participant's reward onto the award: the top place, else the highest milestone", async () => {
    const e = await endedEvent({ rewards: REWARDS });
    const [a, b, c] = [await user(), await user(), await user()];
    await participant(e.id, a.id, { points: 1200 });
    await participant(e.id, b.id, { points: 600 });
    await participant(e.id, c.id, { points: 350 });
    await runEventPhase(prisma);
    const byUser = new Map((await awardsOf(e.id)).map((x) => [x.user_id, x.reward]));
    expect(byUser.size).toBe(3);
    expect(byUser.get(a.id)).toEqual(REWARDS[2]);
    expect(byUser.get(b.id)).toEqual(REWARDS[1]);
    expect(byUser.get(c.id)).toEqual(REWARDS[0]);
  });

  it("only banned users are left out; the eligibility conditions are not re-checked", async () => {
    const e = await endedEvent({ rewards: REWARDS, eligibility: { min_shouts: 5 } });
    const banned = await user({ is_banned: 1 });
    const noShouts = await user();
    await participant(e.id, banned.id, { points: 900 });
    await participant(e.id, noShouts.id, { points: 400 });
    await runEventPhase(prisma);
    const awards = await awardsOf(e.id);
    expect(awards).toHaveLength(1);
    expect(awards[0].user_id).toBe(noShouts.id);
    expect(titleOf(awards[0])).toBe("Победитель");
  });

  it("every award starts awaiting a choice and is notified from the system account with a payload", async () => {
    const e = await endedEvent();
    const a = await user();
    await participant(e.id, a.id, { points: 300 });
    await runEventPhase(prisma);
    const award = await prisma.eventAward.findFirstOrThrow({ where: { user_id: a.id } });
    expect(award.status).toBe("pending_choice");
    expect(award.choice).toBeNull();
    const notes = await prisma.notification.findMany({ where: { type: "event_award_pending" } });
    expect(notes).toHaveLength(1);
    expect(notes[0].actor_id).toBe(SYSTEM_USER_ID);
    expect(notes[0].payload).toEqual({ event_award_id: award.id });
    expect((await prisma.event.findUniqueOrThrow({ where: { id: e.id } })).awards_fixed_at).not.toBeNull();
  });

  it("running twice changes nothing; parallel runs give one set of awards", async () => {
    const e = await endedEvent();
    for (let i = 0; i < 4; i++) await participant(e.id, (await user()).id, { points: 300 + i });
    await Promise.all([fixAwards(prisma, e.id), fixAwards(prisma, e.id), runEventPhase(prisma)]);
    await runEventPhase(prisma);
    expect(await prisma.eventAward.count({ where: { event_id: e.id } })).toBe(4);
    expect(await prisma.notification.count()).toBe(4);
  });

  it("waits for a play still holding the shared lock at ends_at, and counts its points", async () => {
    const e = await endedEvent();
    const a = await user();
    await participant(e.id, a.id, { points: 250 });
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const lockTaken = new Promise<void>((r) => (locked = r));
    const play = prisma.$transaction(async (tx) => {
      await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtextextended(${`evfix:${e.id}`}, 0))`;
      locked();
      await held;
      await tx.eventPointsScore.update({ where: { event_id_user_id: { event_id: e.id, user_id: a.id } }, data: { points: { increment: 50 } } });
    }, { timeout: 20_000 });
    await lockTaken;
    const fixing = fixAwards(prisma, e.id);
    await new Promise((r) => setTimeout(r, 300));
    expect(await prisma.eventAward.count({ where: { event_id: e.id } })).toBe(0);
    release();
    await play;
    await fixing;
    const [award] = await awardsOf(e.id);
    expect(titleOf(award)).toBe("Порог 300");
  });

  it("an event that fails to fix does not hold back the others", async () => {
    const broken = await endedEvent({ game_config: {} });
    const ok = await endedEvent({ rewards: REWARDS });
    for (const e of [broken, ok]) await participant(e.id, (await user()).id, { points: 600 });
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      expect(await runEventPhase(prisma)).toEqual({ fixed: 1, failed: 1 });
      expect(logged).toHaveBeenCalledOnce();
    } finally {
      logged.mockRestore();
    }
    expect(await awardsOf(ok.id)).toHaveLength(1);
    expect((await prisma.event.findUnique({ where: { id: broken.id } }))!.awards_fixed_at).toBeNull();
  });

  it("skips drafts without a start and still-active events", async () => {
    const t = Date.now();
    const draft = await endedEvent({ starts_at: null });
    const active = await endedEvent({ ends_at: new Date(t + 3_600_000), claim_ends_at: new Date(t + 7_200_000) });
    for (const e of [draft, active]) await participant(e.id, (await user()).id, { points: 500 });
    await runEventPhase(prisma);
    expect(await prisma.eventAward.count()).toBe(0);
  });
});

describe("event-phase: nothing happens at «Выбрать игру до»", () => {
  beforeEach(cleanEvents);

  it("leaves every award as it is after claim_ends_at and sends nothing, on every run", async () => {
    const t = Date.now();
    const e = await endedEvent({ ends_at: new Date(t - 60_000), claim_ends_at: new Date(t - 10_000), awards_fixed_at: new Date(t - 50_000) });
    const statuses = ["pending_choice", "chosen", "rejected", "delivered", "forfeited"] as const;
    for (const status of statuses) {
      const u = await user();
      await participant(e.id, u.id);
      await prisma.eventAward.create({ data: { event_id: e.id, user_id: u.id, reward: REWARDS[0], status } });
    }
    const before = await prisma.eventAward.findMany({ where: { event_id: e.id }, orderBy: { id: "asc" } });
    await runEventPhase(prisma);
    await runEventPhase(prisma);
    expect(await prisma.eventAward.findMany({ where: { event_id: e.id }, orderBy: { id: "asc" } })).toEqual(before);
    expect(await prisma.notification.count()).toBe(0);
  });
});
