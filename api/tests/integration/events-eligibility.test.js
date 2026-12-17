import { describe, it, expect, beforeEach, afterAll } from "vitest";
import crypto from "crypto";
import { cleanDb, disconnectDb, authenticatedAgent, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createShout, createParticipant, nextSteamId, steamProfileUrl } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";
import { REASON_TEXT } from "../../src/events/eligibility.js";

const key = () => crypto.randomUUID();
const prisma = () => getTestPrisma();
const DAY = 86_400_000;

describe("Events: eligibility and abuse protection (US5)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  const cases = [
    ["registered too late", () => ({ registered_before: new Date(Date.now() - DAY).toISOString() }), REASON_TEXT.registered_too_late],
    ["not enough shouts", () => ({ min_shouts: 2 }), REASON_TEXT.not_enough_shouts],
  ];

  for (const [name, eligibility, text] of cases) {
    it(`${name}: 403 with the Russian reason on join and act, and in the page state`, async () => {
      const event = await createEvent({ eligibility: eligibility() });
      const user = await createUser({ created_at: new Date() });
      await createShout({ userId: user.id });
      const agent = await authenticatedAgent(user);

      const join = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) });
      expect(join.status).toBe(403);
      expect(join.body.reasons).toEqual([text]);
      expect(await prisma().eventParticipant.count()).toBe(0);

      const page = await agent.get(`/api/v1/events/${event.slug}`);
      expect(page.body.eligibility).toEqual({ eligible: false, reasons: [text] });

      // A participant who became ineligible after joining is refused on act too.
      await createParticipant(event.id, user.id);
      const act = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
      expect(act.status).toBe(403);
      expect(act.body.reasons).toEqual([text]);
      expect(await prisma().eventPointsSpin.count()).toBe(0);
    });
  }

  it("registered_before compares timestamps: one millisecond before the cutoff is enough", async () => {
    const cutoff = new Date(Date.now() - DAY);
    const event = await createEvent({ eligibility: { registered_before: cutoff.toISOString() } });
    const early = await createUser({ created_at: new Date(cutoff.getTime() - 1) });
    const exact = await createUser({ created_at: cutoff });
    expect((await (await authenticatedAgent(early)).get(`/api/v1/events/${event.slug}`)).body.eligibility.eligible).toBe(true);
    expect((await (await authenticatedAgent(exact)).get(`/api/v1/events/${event.slug}`)).body.eligibility.eligible).toBe(false);
  });

  it("deleted shouts do not count; shouts of any date do", async () => {
    const event = await createEvent({ eligibility: { min_shouts: 1 } });
    const user = await createUser();
    const shout = await createShout({ userId: user.id });
    await prisma().shout.update({ where: { id: shout.id }, data: { created_at: new Date(Date.now() - 365 * DAY) } });
    const agent = await authenticatedAgent(user);
    expect((await agent.get(`/api/v1/events/${event.slug}`)).body.eligibility.eligible).toBe(true);
    await prisma().shout.update({ where: { id: shout.id }, data: { is_deleted: 1 } });
    const page = await agent.get(`/api/v1/events/${event.slug}`);
    expect(page.body.eligibility.reasons).toEqual([REASON_TEXT.not_enough_shouts]);
  });

  it("a banned participant is refused on act and nothing is recorded", async () => {
    const event = await createEvent();
    const user = await createUser();
    await createParticipant(event.id, user.id);
    const agent = await authenticatedAgent(user);
    await prisma().user.update({ where: { id: user.id }, data: { is_banned: 1 } });
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    // A banned account's session is refused by auth; either way the action is not recorded.
    expect([401, 403]).toContain(res.status);
    expect(await prisma().eventPointsSpin.count()).toBe(0);
  });
});
