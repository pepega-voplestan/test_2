import { describe, it, expect, beforeEach, afterAll } from "vitest";
import crypto from "crypto";
import { cleanDb, disconnectDb, authenticatedAgent, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createParticipant, nextSteamId, steamProfileUrl } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";

const key = () => crypto.randomUUID();
const prisma = () => getTestPrisma();

/** A logged-in participant of `event`. */
async function player(event) {
  const user = await createUser();
  await createParticipant(event.id, user.id);
  return { user, agent: await authenticatedAgent(user) };
}

describe("Events: concurrency (US1, US5)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  it("10 parallel plays with different keys give 1 spin", async () => {
    const event = await createEvent();
    const { user, agent } = await player(event);
    const results = await Promise.all(Array.from({ length: 10 }, () => agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() })));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(results.filter((r) => r.status === 429)).toHaveLength(9);
    expect(await prisma().eventPointsSpin.count({ where: { user_id: user.id } })).toBe(1);
  });

  it("parallel joins: one user gets 1 participant; two users with one Steam profile get 1 between them", async () => {
    const event = await createEvent();
    const user = await createUser();
    const agent = await authenticatedAgent(user);
    const mine = await Promise.all(Array.from({ length: 5 }, () => agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) })));
    expect(mine.filter((r) => r.status === 201)).toHaveLength(1);
    expect(mine.filter((r) => r.status === 409)).toHaveLength(4);

    const steam_url = steamProfileUrl(nextSteamId());
    const agents = await Promise.all(Array.from({ length: 5 }, async () => authenticatedAgent(await createUser())));
    const shared = await Promise.all(agents.map((a) => a.post(`/api/v1/events/${event.slug}/join`).send({ steam_url })));
    expect(shared.filter((r) => r.status === 201)).toHaveLength(1);
    expect(shared.filter((r) => r.status === 409).every((r) => r.body.error === "Этот профиль Steam уже участвует")).toBe(true);
    expect(await prisma().eventParticipant.count({ where: { event_id: event.id } })).toBe(2);
  });

  it("parallel calls with the same key give 1 row and the same result", async () => {
    const event = await createEvent();
    const { user, agent } = await player(event);
    const k = key();
    const results = await Promise.all(Array.from({ length: 5 }, () => agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: k })));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(new Set(results.map((r) => JSON.stringify(r.body.result))).size).toBe(1);
    expect(results.filter((r) => r.body.replayed === false)).toHaveLength(1);
    expect(await prisma().eventPointsSpin.count({ where: { user_id: user.id } })).toBe(1);
  });

  it("parallel plays keep the score equal to the sum of the spins", async () => {
    const event = await createEvent({ game_config: { allowance: { per_period: 20, period: "calendar_day" } } });
    const { user, agent } = await player(event);
    await Promise.all(Array.from({ length: 20 }, () => agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() })));
    const spins = await prisma().eventPointsSpin.findMany({ where: { event_id: event.id, user_id: user.id } });
    const score = await prisma().eventPointsScore.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: user.id } } });
    expect(spins).toHaveLength(20);
    expect(score.points).toBe(spins.reduce((sum, s) => sum + s.points, 0));
  });

  describe("hard stop at ends_at (FR-013, R3)", () => {
    const MANY = { allowance: { per_period: 100, period: "calendar_day" }, source: { type: "weighted_draw", outcomes: [{ label: "+1", points: 1, weight: 1, jackpot: false }, { label: "+2", points: 2, weight: 1, jackpot: false }] } };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const dbNow = async () => (await prisma().$queryRaw`SELECT clock_timestamp() AS t`)[0].t;

    /** Hold the participant lock in a test transaction until `release()` is called. */
    function holdParticipantLock(eventId, userId) {
      let release;
      const released = new Promise((r) => (release = r));
      let ready;
      const locked = new Promise((r) => (ready = r));
      const done = prisma().$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`evp:${eventId}:${userId}`}, 0))`;
        ready();
        await released;
      }, { timeout: 30_000 });
      return { locked, release: () => release(), done };
    }

    async function waitForLockWaiter() {
      for (let i = 0; i < 100; i++) {
        const [{ n }] = await prisma().$queryRaw`SELECT count(*)::int AS n FROM pg_locks WHERE locktype = 'advisory' AND NOT granted`;
        if (n > 0) return;
        await sleep(20);
      }
      throw new Error("act never waited on the lock");
    }

    it("plays fired across the boundary: none is recorded at or after ends_at, every refusal is 410", async () => {
      const endsAt = new Date(Date.now() + 300);
      const event = await createEvent({ game_config: MANY, ends_at: endsAt });
      const { user, agent } = await player(event);
      const statuses = [];
      const until = endsAt.getTime() + 400;
      while (Date.now() < until) statuses.push((await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() })).status);
      expect(statuses.every((s) => s === 200 || s === 410)).toBe(true);
      expect(statuses).toContain(410);
      const late = await prisma().eventPointsSpin.count({ where: { user_id: user.id, created_at: { gte: endsAt } } });
      expect(late).toBe(0);
    });

    it("an act that waits on the lock across ends_at gets 410 and writes nothing", async () => {
      const endsAt = new Date(Date.now() + 500);
      const event = await createEvent({ game_config: MANY, ends_at: endsAt });
      const { user, agent } = await player(event);
      const lock = holdParticipantLock(event.id, user.id);
      await lock.locked;
      const pending = agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).then((r) => r);
      await waitForLockWaiter();
      await sleep(Math.max(0, endsAt.getTime() - Date.now()) + 150);
      lock.release();
      await lock.done;
      const res = await pending;
      expect(res.status).toBe(410);
      expect(await prisma().eventPointsSpin.count({ where: { user_id: user.id } })).toBe(0);
    });

    it("a join waits while awards are being fixed (the event lock held exclusive)", async () => {
      const event = await createEvent();
      let release;
      const released = new Promise((r) => (release = r));
      let ready;
      const locked = new Promise((r) => (ready = r));
      const fixing = prisma().$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`evfix:${event.id}`}, 0))`;
        ready();
        await released;
      }, { timeout: 30_000 });
      await locked;
      const agent = await authenticatedAgent(await createUser());
      const pending = agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) }).then((r) => r);
      await waitForLockWaiter();
      expect(await prisma().eventParticipant.count({ where: { event_id: event.id } })).toBe(0);
      release();
      await fixing;
      expect((await pending).status).toBe(201);
    });

    it("created_at is the clock read after the lock, not the transaction start", async () => {
      const event = await createEvent({ game_config: MANY });
      const { user, agent } = await player(event);
      const lock = holdParticipantLock(event.id, user.id);
      await lock.locked;
      const pending = agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).then((r) => r);
      await waitForLockWaiter();
      await sleep(100);
      const beforeRelease = await dbNow();
      lock.release();
      await lock.done;
      expect((await pending).status).toBe(200);
      const spin = await prisma().eventPointsSpin.findFirst({ where: { user_id: user.id } });
      expect(spin.created_at.getTime()).toBeGreaterThanOrEqual(beforeRelease.getTime());
    });

    it("a retry with a used key after ends_at returns the stored result, not 410", async () => {
      const endsAt = new Date(Date.now() + 600);
      const event = await createEvent({ game_config: MANY, ends_at: endsAt });
      const { agent } = await player(event);
      const k = key();
      const first = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: k });
      expect(first.status).toBe(200);
      await sleep(Math.max(0, endsAt.getTime() - Date.now()) + 100);
      const retry = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: k });
      expect(retry.status).toBe(200);
      expect(retry.body.replayed).toBe(true);
      expect(retry.body.result).toEqual(first.body.result);
      expect((await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() })).status).toBe(410);
    });
  });
});
