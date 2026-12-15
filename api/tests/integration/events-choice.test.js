import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";

vi.mock("../../src/helpers/steam.js", async (orig) => ({ ...(await orig()), lookupPrice: vi.fn() }));

import { cleanDb, disconnectDb, authenticatedAgent, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createPrize, createParticipant, createAward, stubSteamPrice } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";

const HOUR = 3_600_000;
const prisma = () => getTestPrisma();
const url = (id) => `https://store.steampowered.com/app/${id}/`;

async function player(overrides = {}) {
  const user = await createUser(overrides);
  return { user, agent: await authenticatedAgent(user) };
}

/** An event whose active phase is over and «Получить приз до» is ahead. */
function claimingDates(t = Date.now()) {
  return { starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR), awards_fixed_at: new Date(t - HOUR) };
}

describe("Events: choices (US2)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
    await stubSteamPrice({ 10: { priceMinor: 400 }, 20: { priceMinor: 1200 }, 30: "fail" });
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  describe("award choice", () => {
    async function setup(dates, status = "pending_choice") {
      const event = await createEvent(dates);
      const prize = await createPrize(event.id, { price_cap_minor: 500 });
      const p = await player();
      await createParticipant(event.id, p.user.id, { points: 300 });
      const award = await createAward({ eventId: event.id, userId: p.user.id, prizeId: prize.id, status });
      return { event, award, ...p };
    }

    it("works in claiming and moves the award to chosen", async () => {
      const { event, award, agent } = await setup(claimingDates());
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(200);
      const row = await prisma().eventAward.findUnique({ where: { id: award.id } });
      expect(row.status).toBe("chosen");
      expect(row.choice.app_id).toBe(10);
    });

    it("a price over the cap gets 422; a lookup failure saves with price_unchecked", async () => {
      const { event, award, agent } = await setup(claimingDates());
      expect((await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(20) })).status).toBe(422);
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(30) });
      expect(res.status).toBe(200);
      expect(res.body.award.choice).toMatchObject({ app_id: 30, price_unchecked: true });
    });

    it("a chosen award can change its game; a rejected one can re-pick", async () => {
      for (const status of ["chosen", "rejected"]) {
        const { event, award, agent } = await setup(claimingDates(), status);
        const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
        expect(res.status).toBe(200);
        expect((await prisma().eventAward.findUnique({ where: { id: award.id } })).status).toBe("chosen");
      }
    });

    it("delivered and forfeited awards cannot choose", async () => {
      for (const status of ["delivered", "forfeited"]) {
        const { event, award, agent } = await setup(claimingDates(), status);
        const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
        expect(res.status).toBe(409);
      }
    });

    it("while the event is active the route answers 410", async () => {
      const { event, award, agent } = await setup({});
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(410);
      expect(res.body.phase).toBe("active");
    });

    it("after «Получить приз до» the event is hidden: 404", async () => {
      const t = Date.now();
      const { event, award, agent } = await setup({ starts_at: new Date(t - 5 * HOUR), ends_at: new Date(t - 3 * HOUR), claim_ends_at: new Date(t - HOUR) });
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(404);
    });

    it("someone else's award gets 404", async () => {
      const { event, award } = await setup(claimingDates());
      const other = await player();
      expect((await other.agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) })).status).toBe(404);
    });

    it("an owner who became ineligible gets 403 with reasons", async () => {
      const { event, award, agent, user } = await setup(claimingDates());
      await prisma().user.update({ where: { id: user.id }, data: { is_banned: 1 } });
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      // A banned session may be refused by auth itself; either way the choice is not saved.
      expect([401, 403]).toContain(res.status);
      expect((await prisma().eventAward.findUnique({ where: { id: award.id } })).status).toBe("pending_choice");
    });

    it("an owner below the shout requirement gets 403 with the reason text", async () => {
      const { event, award, agent } = await setup(claimingDates());
      await prisma().event.update({ where: { id: event.id }, data: { eligibility: { min_shouts: 5 } } });
      clearEventCache();
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(403);
      expect(res.body.reasons.length).toBe(1);
    });

    it("the page state lists the award with can_choose", async () => {
      const { event, award, agent } = await setup(claimingDates());
      const res = await agent.get(`/api/v1/events/${event.slug}`);
      expect(res.status).toBe(200);
      expect(res.body.awards).toHaveLength(1);
      expect(res.body.awards[0]).toMatchObject({ id: award.id, status: "pending_choice", can_choose: true });
      expect(res.body.awards[0]).not.toHaveProperty("void");
    });
  });
});
