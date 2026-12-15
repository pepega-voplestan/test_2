import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { authenticatedAgent, cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createPrize, createAward, createNotification } from "../fixtures/index.js";
import { SYSTEM_USER_ID } from "../../src/helpers/system-user.js";

const HOUR = 3_600_000;

describe("Events: award notifications in GET /notifications", () => {
  beforeEach(cleanDb);
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  async function setup() {
    const t = Date.now();
    const event = await createEvent({ slug: "winter-sale", starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR) });
    const prize = await createPrize(event.id, { title: "Игра до 5 €" });
    const user = await createUser();
    const award = await createAward({ eventId: event.id, userId: user.id, prizeId: prize.id, reason: null });
    return { event, prize, user, award, agent: await authenticatedAgent(user) };
  }

  it("an award notification carries the event part, from the system account", async () => {
    const { user, award, agent } = await setup();
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: award.id } });
    const res = await agent.get("/api/v1/notifications");
    expect(res.status).toBe(200);
    const [n] = res.body.notifications;
    expect(n.actor.name).toBe("Администрация");
    expect(n.event).toEqual({ title: "Тестовое событие", path: "/winter-sale", prize_title: "Игра до 5 €", reason: null, can_claim: true, game_name: null });
  });

  it("a missing award or a malformed payload leaves the event part out, never an error", async () => {
    const { user, agent } = await setup();
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: randomUUID() } });
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_rejected", payload: { nope: 1 } });
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_delivered" });
    const res = await agent.get("/api/v1/notifications");
    expect(res.status).toBe(200);
    expect(res.body.notifications).toHaveLength(3);
    expect(res.body.notifications.every((n) => !("event" in n))).toBe(true);
  });

  it("a rejection keeps the reason it was sent with after the user re-picks", async () => {
    const { user, award, agent } = await setup();
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_rejected", payload: { event_award_id: award.id, reason: "Игра недоступна в регионе" } });
    const [n] = (await agent.get("/api/v1/notifications")).body.notifications;
    expect(n.event.reason).toBe("Игра недоступна в регионе");
  });

  it("can_claim is false once the award is delivered", async () => {
    const { user, award, agent } = await setup();
    await getTestPrisma().eventAward.update({ where: { id: award.id }, data: { status: "delivered" } });
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_delivered", payload: { event_award_id: award.id } });
    const [n] = (await agent.get("/api/v1/notifications")).body.notifications;
    expect(n.event.can_claim).toBe(false);
  });
});
