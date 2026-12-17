import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, disconnectDb, authenticatedAgent, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createParticipant, createAward } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";

const HOUR = 3_600_000;
const prisma = () => getTestPrisma();
const url = (id) => `https://store.steampowered.com/app/${id}/`;

async function player(overrides = {}) {
  const user = await createUser(overrides);
  return { user, agent: await authenticatedAgent(user) };
}

/** An event whose active phase is over and «Выбрать игру до» is ahead. */
function claimingDates(t = Date.now()) {
  return { starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR), awards_fixed_at: new Date(t - HOUR) };
}

describe("Events: choices (US2)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  describe("award choice", () => {
    async function setup(dates, status = "pending_choice") {
      const event = await createEvent(dates);
      const p = await player();
      await createParticipant(event.id, p.user.id, { points: 300 });
      const award = await createAward({ eventId: event.id, userId: p.user.id, status, ...(status === "rejected" ? { reason: "Дороже лимита" } : {}) });
      return { event, award, ...p };
    }

    it("works in claiming, stores only the parsed link and fetches nothing", async () => {
      const fetchSpy = vi.spyOn(globalThis, "fetch");
      const { event, award, agent } = await setup(claimingDates());
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: "https://store.steampowered.com/app/10/Counter_Strike/?l=russian" });
      expect(res.status).toBe(200);
      expect(res.body.award).toMatchObject({ status: "chosen", choice: { app_id: 10, app_url: url(10) }, currency: "EUR", can_choose: true });
      const row = await prisma().eventAward.findUnique({ where: { id: award.id } });
      expect(row.status).toBe("chosen");
      expect(row.choice).toEqual({ app_id: 10, app_url: url(10) });
      expect(fetchSpy).not.toHaveBeenCalled();
      fetchSpy.mockRestore();
    });

    it("a link that is not a store game page is 400", async () => {
      const { event, award, agent } = await setup(claimingDates());
      for (const app_url of ["https://example.com/app/10/", "https://store.steampowered.com/search/?term=x"]) {
        const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe("Нужна ссылка на страницу игры в магазине Steam");
      }
    });

    it("a chosen award can change its game; a rejected one can re-pick", async () => {
      for (const status of ["chosen", "rejected"]) {
        const { event, award, agent } = await setup(claimingDates(), status);
        const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
        expect(res.status).toBe(200);
        const row = await prisma().eventAward.findUnique({ where: { id: award.id } });
        expect(row.status).toBe("chosen");
        expect(row.reason).toBeNull();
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

    it("after «Выбрать игру до» the page is read-only («Выбор игры закрыт», 410) while an award is open", async () => {
      const t = Date.now();
      const { event, award, agent } = await setup({ starts_at: new Date(t - 5 * HOUR), ends_at: new Date(t - 3 * HOUR), claim_ends_at: new Date(t - HOUR), awards_fixed_at: new Date(t - 3 * HOUR) });
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(410);
      expect(res.body).toMatchObject({ error: "Выбор игры закрыт", phase: "delivering" });
      const page = await agent.get(`/api/v1/events/${event.slug}`);
      expect(page.body.event.phase).toBe("delivering");
      expect(page.body.awards[0].can_choose).toBe(false);
    });

    it("someone else's award gets 404", async () => {
      const { event, award } = await setup(claimingDates());
      const other = await player();
      expect((await other.agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) })).status).toBe(404);
    });

    it("a banned owner is refused and the choice is not saved", async () => {
      const { event, award, agent, user } = await setup(claimingDates());
      await prisma().user.update({ where: { id: user.id }, data: { is_banned: 1 } });
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      // A banned session may be refused by auth itself; either way the choice is not saved.
      expect([401, 403]).toContain(res.status);
      expect((await prisma().eventAward.findUnique({ where: { id: award.id } })).status).toBe("pending_choice");
    });

    it("an owner now below the entry conditions can still choose: only a ban is re-checked (FR-016)", async () => {
      const { event, award, agent } = await setup(claimingDates());
      // The user has no shouts and was registered just now, so both conditions fail.
      await prisma().event.update({ where: { id: event.id }, data: { eligibility: { min_shouts: 5, registered_before: new Date(Date.now() - HOUR).toISOString() } } });
      clearEventCache();
      const res = await agent.put(`/api/v1/events/${event.slug}/awards/${award.id}/choice`).send({ app_url: url(10) });
      expect(res.status).toBe(200);
      expect(res.body.award.status).toBe("chosen");
    });

    it("the page state lists the award with can_choose", async () => {
      const { event, award, agent } = await setup(claimingDates());
      const res = await agent.get(`/api/v1/events/${event.slug}`);
      expect(res.status).toBe(200);
      expect(res.body.awards).toHaveLength(1);
      expect(res.body.awards[0]).toEqual({
        id: award.id, status: "pending_choice", reward: { min_points: 300, title: "Игра до 5 €", cap_minor: 500 }, currency: "EUR",
        choice: null, reason: null, delivered_at: null, can_choose: true,
      });
    });
  });
});
