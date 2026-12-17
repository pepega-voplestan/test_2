import { describe, it, expect, beforeEach, afterAll } from "vitest";
import { randomUUID } from "crypto";
import { authenticatedAgent, cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createParticipant, createAward, createNotification } from "../fixtures/index.js";
import { SYSTEM_USER_ID, SYSTEM_USER_NAME } from "../../src/helpers/system-user.js";

const HOUR = 3_600_000;

describe("Events: award notifications in GET /notifications", () => {
  beforeEach(cleanDb);
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  async function setup(dates) {
    const t = Date.now();
    const event = await createEvent({ slug: "winter-sale", starts_at: new Date(t - 3 * HOUR), ends_at: new Date(t - HOUR), claim_ends_at: new Date(t + HOUR), awards_fixed_at: new Date(t - HOUR), ...dates });
    const user = await createUser();
    await createParticipant(event.id, user.id);
    const award = await createAward({ eventId: event.id, userId: user.id, reason: null });
    return { event, user, award, agent: await authenticatedAgent(user) };
  }
  const afterClaimEnd = (t = Date.now()) => ({ starts_at: new Date(t - 5 * HOUR), ends_at: new Date(t - 3 * HOUR), claim_ends_at: new Date(t - HOUR), awards_fixed_at: new Date(t - 3 * HOUR) });

  it("an award notification carries the event part, from the system account", async () => {
    const { user, award, agent } = await setup();
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: award.id } });
    const res = await agent.get("/api/v1/notifications");
    expect(res.status).toBe(200);
    const [n] = res.body.notifications;
    expect(n.actor.name).toBe(SYSTEM_USER_NAME);
    expect(n.event).toEqual({ title: "Тестовое событие", path: "/winter-sale", reward_title: "Игра до 5 €", reason: null, can_choose: true });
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

  it("can_choose is false once the award is delivered", async () => {
    const { user, award, agent } = await setup();
    await getTestPrisma().eventAward.update({ where: { id: award.id }, data: { status: "delivered" } });
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_delivered", payload: { event_award_id: award.id } });
    const [n] = (await agent.get("/api/v1/notifications")).body.notifications;
    expect(n.event.can_choose).toBe(false);
  });

  it("the link stays while the event is read-only after «Выбрать игру до», and goes once it is hidden", async () => {
    const { user, award, agent } = await setup(afterClaimEnd());
    await createNotification({ userId: user.id, actorId: SYSTEM_USER_ID, type: "event_award_pending", payload: { event_award_id: award.id } });
    let [n] = (await agent.get("/api/v1/notifications")).body.notifications;
    expect(n.event).toMatchObject({ path: "/winter-sale", can_choose: false });

    await getTestPrisma().eventAward.update({ where: { id: award.id }, data: { status: "forfeited", reason: "Не выбрал игру" } });
    [n] = (await agent.get("/api/v1/notifications")).body.notifications;
    expect(n.event).toMatchObject({ path: null, can_choose: false, reward_title: "Игра до 5 €" });
  });
});
