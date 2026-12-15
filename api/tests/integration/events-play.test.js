import { describe, it, expect, beforeEach, afterAll } from "vitest";
import crypto from "crypto";
import { cleanDb, disconnectDb, authenticatedAgent, request, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createParticipant, nextSteamId, steamProfileUrl } from "../fixtures/index.js";
import { clearEventCache } from "../../src/events/event-service.js";

const key = () => crypto.randomUUID();
const prisma = () => getTestPrisma();

async function player(overrides = {}) {
  const user = await createUser(overrides);
  return { user, agent: await authenticatedAgent(user) };
}

/** A logged-in user who has already joined `event` with a fresh Steam profile. */
async function joined(event, overrides = {}) {
  const p = await player(overrides);
  await p.agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) }).expect(201);
  return p;
}

describe("Events: play (US1)", () => {
  beforeEach(async () => {
    await cleanDb();
    clearEventCache();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  it("join records the Steam profile; act then plays", async () => {
    const event = await createEvent({ prizes: [{}] });
    const { user, agent } = await player();
    const steamId = nextSteamId();
    const join = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: `steamcommunity.com/profiles/${steamId}/` });
    expect(join.status).toBe(201);
    expect(join.body.me).toMatchObject({ points: 0, steam_url: steamProfileUrl(steamId) });
    const p = await prisma().eventParticipant.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: user.id } } });
    expect(p.steam_id).toBe(steamId);
    expect(p.kind_data.steam.url).toBe(steamProfileUrl(steamId));

    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key(), input: {} });
    expect(res.status).toBe(200);
    expect([10, 20]).toContain(res.body.result.points);
    expect(res.body.replayed).toBe(false);
    expect(res.body.me.points).toBe(res.body.result.points);
    expect(res.body.server_now).toBeTruthy();
  });

  it("act before join is refused", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Сначала укажите профиль Steam");
  });

  it("join refuses a vanity /id/ link, a short id, a non-Steam link and an empty one", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const cases = [
      ["https://steamcommunity.com/id/someone", /steamcommunity\.com\/profiles/],
      ["https://steamcommunity.com/profiles/123", /steamcommunity\.com\/profiles/],
      ["https://example.com/profiles/76561198000000001", /^Неверная ссылка для Steam$/],
      ["", /^Укажите ссылку на профиль Steam$/],
    ];
    for (const [steam_url, message] of cases) {
      const res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url });
      expect(res.status).toBe(400);
      expect(res.body.error).toMatch(message);
      expect(res.body.field).toBe("steam_url");
    }
    expect(await prisma().eventParticipant.count()).toBe(0);
  });

  it("join twice is 409; a Steam profile already in the event is 409 for someone else", async () => {
    const event = await createEvent();
    const steam_url = steamProfileUrl(nextSteamId());
    const a = await player();
    const b = await player();
    await a.agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url }).expect(201);
    const again = await a.agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) });
    expect(again.status).toBe(409);
    expect(again.body.error).toBe("Вы уже участвуете");
    const taken = await b.agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url });
    expect(taken.status).toBe(409);
    expect(taken.body.error).toBe("Этот профиль Steam уже участвует");
  });

  it("the same Steam profile may join two different events", async () => {
    const steam_url = steamProfileUrl(nextSteamId());
    const { agent } = await player();
    for (const e of [await createEvent(), await createEvent()]) {
      await agent.post(`/api/v1/events/${e.slug}/join`).send({ steam_url }).expect(201);
    }
  });

  it("an ineligible user cannot join and sees the reasons", async () => {
    const event = await createEvent({ eligibility: { min_shouts: 1 } });
    const { agent } = await player();
    const res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) });
    expect(res.status).toBe(403);
    expect(res.body.reasons).toHaveLength(1);
  });

  it("the Steam profile can be changed while active, not after", async () => {
    const event = await createEvent();
    const { user, agent } = await joined(event);
    const next = nextSteamId();
    const res = await agent.put(`/api/v1/events/${event.slug}/steam-profile`).send({ steam_url: steamProfileUrl(next) });
    expect(res.status).toBe(200);
    expect(res.body.me.steam_url).toBe(steamProfileUrl(next));
    expect((await prisma().eventParticipant.findFirst({ where: { user_id: user.id } })).steam_id).toBe(next);

    const other = await joined(event);
    const clash = await other.agent.put(`/api/v1/events/${event.slug}/steam-profile`).send({ steam_url: steamProfileUrl(next) });
    expect(clash.status).toBe(409);

    const t = Date.now();
    await prisma().event.update({ where: { id: event.id }, data: { ends_at: new Date(t - 1000) } });
    clearEventCache();
    const late = await agent.put(`/api/v1/events/${event.slug}/steam-profile`).send({ steam_url: steamProfileUrl(nextSteamId()) });
    expect(late.status).toBe(410);
    expect(late.body.phase).toBe("claiming");
  });

  it("changing the profile before joining is 404", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const res = await agent.put(`/api/v1/events/${event.slug}/steam-profile`).send({ steam_url: steamProfileUrl(nextSteamId()) });
    expect(res.status).toBe(404);
  });

  it("a second action the same day gets 429 with next_action_at", async () => {
    const event = await createEvent();
    const { agent } = await joined(event);
    await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).expect(200);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/^Следующая попытка через /);
    expect(new Date(res.body.next_action_at).getTime()).toBeGreaterThan(Date.now());
  });

  it("the same idempotency_key replays the stored result and adds one row", async () => {
    const event = await createEvent();
    const { user, agent } = await joined(event);
    const k = key();
    const first = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: k });
    const second = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: k });
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.result).toEqual(first.body.result);
    expect(await prisma().eventAction.count({ where: { user_id: user.id } })).toBe(1);
  });

  it("a 0-point outcome uses up the allowance and leaves points unchanged", async () => {
    const event = await createEvent({
      game_config: { allowance: { per_period: 1, period: "calendar_day" }, source: { type: "weighted_draw", outcomes: [{ label: "Мимо", points: 0, weight: 1, jackpot: false }, { label: "Тоже мимо", points: 0, weight: 1, jackpot: false }] } },
    });
    const { user, agent } = await joined(event);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.body.result.points).toBe(0);
    expect(res.body.me.points).toBe(0);
    expect(res.body.me.actions_left).toBe(0);
    expect(await prisma().eventAction.count({ where: { user_id: user.id } })).toBe(1);
    const p = await prisma().eventParticipant.findFirst({ where: { user_id: user.id } });
    expect(p.reached_points_at).toBeNull();
  });

  it("an action after ends_at gets 410 with the phase", async () => {
    const t = Date.now();
    const event = await createEvent({ starts_at: new Date(t - 7200_000), ends_at: new Date(t - 1000) });
    const { agent } = await player();
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(410);
    expect(res.body.phase).toBe("claiming");
  });

  it("GET /events/:slug returns the page state with me, place and top", async () => {
    const event = await createEvent({ prizes: [{ award_rule: { type: "milestone", threshold: 300 } }, { title: "Топ", price_cap_minor: 10000, award_rule: { type: "top", rank: 1 } }] });
    const other = await createUser();
    await createParticipant(event.id, other.id, { points: 500 });
    const { agent } = await joined(event);
    await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).expect(200);

    const res = await agent.get(`/api/v1/events/${event.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.event).toMatchObject({ slug: event.slug, phase: "active", mechanic: "points", frontend: null });
    expect(res.body.event.view.milestones).toEqual([{ threshold: 300, prize_title: "Игра до 5 €", cap_minor: 500, currency: "EUR" }]);
    expect(res.body.event.view.top_prizes[0].rank).toBe(1);
    expect(res.body.eligibility).toEqual({ eligible: true, reasons: [] });
    expect(res.body.me).toMatchObject({ place: 2, actions_left: 0 });
    expect(res.body.me.steam_url).toMatch(/^https:\/\/steamcommunity\.com\/profiles\/7656119\d{10}$/);
    expect(res.body.me.next_milestone.threshold).toBe(300);
    expect(res.body.top.map((r) => r.place)).toEqual([1, 2]);
    expect(res.body.top[0]).toEqual({ place: 1, username: other.username, points: 500 });
    expect(res.body.awards).toEqual([]);
    expect(res.body.gifting_profile_url).toBe("https://steamcommunity.com/id/vopley");
  });

  it("GET /events/:slug before joining has me = null", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const res = await agent.get(`/api/v1/events/${event.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.me).toBeNull();
  });

  it("guests get 401 everywhere", async () => {
    const event = await createEvent();
    const r = await request();
    expect((await r.get(`/api/v1/events/${event.slug}`)).status).toBe(401);
    expect((await r.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() })).status).toBe(401);
    expect((await r.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) })).status).toBe(401);
  });

  it("drafts (no start, or a start ahead) and hidden events are 404", async () => {
    const t = Date.now();
    const { agent } = await player();
    const events = [
      await createEvent({ starts_at: null, ends_at: null, claim_ends_at: null }),
      await createEvent({ starts_at: new Date(t + 3600_000), ends_at: new Date(t + 7200_000), claim_ends_at: new Date(t + 9000_000) }),
      await createEvent({ starts_at: new Date(t - 9000), ends_at: new Date(t - 5000), claim_ends_at: new Date(t - 1000) }),
    ];
    for (const e of events) {
      const res = await agent.get(`/api/v1/events/${e.slug}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Событие не найдено");
    }
    expect((await agent.get("/api/v1/events/no-such-event")).status).toBe(404);
  });

  it("two events active at once keep separate allowance, points and top lists (FR-007)", async () => {
    const a = await createEvent();
    const b = await createEvent();
    const { user, agent } = await player();
    for (const e of [a, b]) await agent.post(`/api/v1/events/${e.slug}/join`).send({ steam_url: steamProfileUrl(nextSteamId()) }).expect(201);
    await agent.post(`/api/v1/events/${a.slug}/act`).send({ idempotency_key: key() }).expect(200);
    const second = await agent.post(`/api/v1/events/${b.slug}/act`).send({ idempotency_key: key() });
    expect(second.status).toBe(200);
    const pa = await prisma().eventParticipant.findUnique({ where: { event_id_user_id: { event_id: a.id, user_id: user.id } } });
    const pb = await prisma().eventParticipant.findUnique({ where: { event_id_user_id: { event_id: b.id, user_id: user.id } } });
    expect(pa.id).not.toBe(pb.id);
    const other = await createUser();
    await createParticipant(b.id, other.id, { points: 999 });
    clearEventCache();
    const pageA = await agent.get(`/api/v1/events/${a.slug}`);
    expect(pageA.body.top.map((r) => r.username)).toEqual([user.username]);
  });

  it("an idempotency_key that is not a uuid is refused", async () => {
    const event = await createEvent();
    const { agent } = await joined(event);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: "x" });
    expect(res.status).toBe(400);
  });
});
