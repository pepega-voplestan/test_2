import { describe, it, expect, beforeEach, afterEach, afterAll, vi } from "vitest";
import crypto from "crypto";
import { cleanDb, disconnectDb, authenticatedAgent, request, getTestPrisma } from "../helpers.js";
import { createUser, createEvent, createParticipant, setPoints, nextSteamId, steamProfileUrl } from "../fixtures/index.js";
import { SYSTEM_USER_ID } from "../../src/helpers/system-user.js";
import { clearEventCache } from "../../src/events/event-service.js";
import { STEAM_NOT_FOUND, STEAM_UNAVAILABLE } from "../../src/events/steam-profile.js";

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
    const event = await createEvent();
    const { user, agent } = await player();
    const steamId = nextSteamId();
    const join = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: `steamcommunity.com/profiles/${steamId}/` });
    expect(join.status).toBe(201);
    expect(join.body.me).toEqual({ steam_url: steamProfileUrl(steamId) });
    expect(join.body.game.me).toMatchObject({ points: 0, plays_left: 1, next_play_at: null });
    const p = await prisma().eventParticipant.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: user.id } } });
    expect(p.steam_id).toBe(steamId);
    // onJoin created the mechanic's score row in the same transaction.
    expect(await prisma().eventPointsScore.findUnique({ where: { event_id_user_id: { event_id: event.id, user_id: user.id } } })).toMatchObject({ points: 0 });

    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(200);
    expect([10, 20]).toContain(res.body.result.points);
    expect(res.body.result).toMatchObject({ jackpot: false, label: `+${res.body.result.points}` });
    expect(res.body.replayed).toBe(false);
    expect(res.body.game.me.points).toBe(res.body.result.points);
    expect(res.body.server_now).toBeTruthy();
  });

  it("act before join is refused", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe("Сначала укажите профиль Steam");
  });

  it("join refuses a short id, a nickname with bad characters, a non-Steam link and an empty one", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const cases = [
      ["https://steamcommunity.com/profiles/123", /SteamID64/],
      ["https://steamcommunity.com/id/no.dots.here", /SteamID64/],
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

  describe("Steam nicknames", () => {
    const ID = "76561198000000077";
    const xml = (body) => new Response(`<?xml version="1.0"?><profile>${body}</profile>`, { status: 200 });
    let fetchSpy;
    beforeEach(() => {
      // The keyless path unless a test sets a key.
      vi.stubEnv("STEAM_API_KEY", "");
      fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => xml(`<steamID64>${ID}</steamID64><steamID><![CDATA[Nick]]></steamID>`));
    });
    afterEach(() => {
      fetchSpy.mockRestore();
      vi.unstubAllEnvs();
    });

    describe("with STEAM_API_KEY", () => {
      const WEB_ID = "76561198000000088";
      const webApi = (response, status = 200) => new Response(JSON.stringify({ response }), { status });
      const urls = () => fetchSpy.mock.calls.map((c) => new URL(c[0]).host);
      beforeEach(() => vi.stubEnv("STEAM_API_KEY", "test-key"));

      it("the Web API resolves the nickname; the XML profile is not asked", async () => {
        fetchSpy.mockResolvedValueOnce(webApi({ success: 1, steamid: WEB_ID }));
        const event = await createEvent();
        const res = await (await player()).agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
        expect(res.status).toBe(201);
        expect(res.body.me.steam_url).toBe(`https://steamcommunity.com/profiles/${WEB_ID}`);
        expect(urls()).toEqual(["api.steampowered.com"]);
        const asked = new URL(fetchSpy.mock.calls[0][0]);
        expect(asked.pathname).toBe("/ISteamUser/ResolveVanityURL/v1/");
        expect([asked.searchParams.get("key"), asked.searchParams.get("vanityurl")]).toEqual(["test-key", "someone"]);
      });

      it("the Web API's no match is a 400 at once, without the XML profile", async () => {
        fetchSpy.mockResolvedValueOnce(webApi({ success: 42, message: "No match" }));
        const event = await createEvent();
        const res = await (await player()).agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "nobody-here" });
        expect(res.status).toBe(400);
        expect(res.body.error).toBe(STEAM_NOT_FOUND);
        expect(urls()).toEqual(["api.steampowered.com"]);
      });

      it("a failing Web API (bad key, outage) falls back to the XML profile", async () => {
        fetchSpy.mockResolvedValueOnce(webApi(undefined, 403));
        const event = await createEvent();
        const res = await (await player()).agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
        expect(res.status).toBe(201);
        expect(res.body.me.steam_url).toBe(`https://steamcommunity.com/profiles/${ID}`);
        expect(urls()).toEqual(["api.steampowered.com", "steamcommunity.com"]);
      });
    });

    it("an id/ link, a bare nickname and a bare SteamID64 all join, stored as the SteamID64", async () => {
      for (const steam_url of ["https://steamcommunity.com/id/someone/", "someone", ID]) {
        const event = await createEvent();
        const { agent } = await player();
        const res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url });
        expect(res.status).toBe(201);
        expect(res.body.me.steam_url).toBe(`https://steamcommunity.com/profiles/${ID}`);
      }
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(fetchSpy.mock.calls[0][0]).toBe("https://steamcommunity.com/id/someone/?xml=1");
    });

    it("a nickname of a profile already in the event is the same Steam account: 409", async () => {
      const event = await createEvent();
      expect((await (await player()).agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: ID })).status).toBe(201);
      const res = await (await player()).agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
      expect(res.status).toBe(409);
    });

    it("an unknown nickname is 400, an unreachable Steam is 503 after one retry; nothing is stored", async () => {
      const event = await createEvent();
      const { agent } = await player();
      fetchSpy.mockResolvedValueOnce(xml("<error><![CDATA[The specified profile could not be found.]]></error>"));
      let res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "nobody-here" });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ error: STEAM_NOT_FOUND, field: "steam_url" });
      fetchSpy.mockClear();
      fetchSpy.mockRejectedValueOnce(new Error("timeout")).mockRejectedValueOnce(new Error("timeout"));
      res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
      // 503, not 502: Cloudflare would replace a 502 with its own page.
      expect(res.status).toBe(503);
      expect(res.body.error).toBe(STEAM_UNAVAILABLE);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(await prisma().eventParticipant.count()).toBe(0);
    });

    it("a Steam hiccup is retried once: a 429, then the profile, joins", async () => {
      const event = await createEvent();
      const { agent } = await player();
      fetchSpy.mockClear();
      fetchSpy.mockResolvedValueOnce(new Response("", { status: 429 }));
      const res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
      expect(res.status).toBe(201);
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it("a 404 from Steam is not retried", async () => {
      const event = await createEvent();
      const { agent } = await player();
      fetchSpy.mockClear();
      fetchSpy.mockResolvedValueOnce(new Response("", { status: 404 }));
      const res = await agent.post(`/api/v1/events/${event.slug}/join`).send({ steam_url: "someone" });
      expect(res.status).toBe(503);
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });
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

  it("a second play the same day gets 429 with next_play_at", async () => {
    const event = await createEvent();
    const { agent } = await joined(event);
    await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).expect(200);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(429);
    expect(res.body.error).toMatch(/^Следующая попытка через /);
    expect(new Date(res.body.next_play_at).getTime()).toBeGreaterThan(Date.now());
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
    expect(await prisma().eventPointsSpin.count({ where: { user_id: user.id } })).toBe(1);
    const spin = await prisma().eventPointsSpin.findFirst({ where: { user_id: user.id } });
    const moscowDay = new Date(spin.created_at.getTime() + 3 * 3_600_000).toISOString().slice(0, 10);
    expect(spin.period_key.toISOString()).toBe(`${moscowDay}T00:00:00.000Z`);
    const score = await prisma().eventPointsScore.findFirst({ where: { user_id: user.id } });
    expect(score.points).toBe(first.body.result.points);
  });

  it("a 0-point outcome uses up the allowance and leaves points unchanged", async () => {
    const event = await createEvent({
      game_config: { source: { type: "weighted_draw", outcomes: [{ label: "Мимо", points: 0, weight: 1, jackpot: false }, { label: "Тоже мимо", points: 0, weight: 1, jackpot: false }] } },
    });
    const { user, agent } = await joined(event);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.body.result.points).toBe(0);
    expect(res.body.game.me.points).toBe(0);
    expect(res.body.game.me.plays_left).toBe(0);
    expect(await prisma().eventPointsSpin.count({ where: { user_id: user.id } })).toBe(1);
    const score = await prisma().eventPointsScore.findFirst({ where: { user_id: user.id } });
    expect(score.reached_points_at).toBeNull();
  });

  it("an action after ends_at gets 410 with the phase", async () => {
    const t = Date.now();
    const event = await createEvent({ starts_at: new Date(t - 7200_000), ends_at: new Date(t - 1000) });
    const { agent } = await player();
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() });
    expect(res.status).toBe(410);
    expect(res.body.phase).toBe("claiming");
  });

  it("GET /events/:slug returns the page state with me, the game block and the top", async () => {
    const event = await createEvent({ rewards: [{ min_points: 300, title: "Игра до 5 €", cap_minor: 500 }, { top_rank: 1, title: "Топ", cap_minor: 10000 }] });
    const other = await createUser();
    await createParticipant(event.id, other.id, { points: 500 });
    const { agent } = await joined(event);
    await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: key() }).expect(200);

    const res = await agent.get(`/api/v1/events/${event.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.event).toMatchObject({ slug: event.slug, phase: "active", mechanic: "points", frontend: null });
    expect(res.body.event.view.milestones).toEqual([{ min_points: 300, title: "Игра до 5 €", cap_minor: 500 }]);
    expect(res.body.event.view.top_rewards).toEqual([{ top_rank: 1, title: "Топ", cap_minor: 10000 }]);
    expect(res.body.event.view.currency).toBe("EUR");
    expect(res.body.eligibility).toEqual({ eligible: true, reasons: [] });
    expect(res.body.me.steam_url).toMatch(/^https:\/\/steamcommunity\.com\/profiles\/7656119\d{10}$/);
    expect(res.body.game.me).toMatchObject({ place: 2, plays_left: 0 });
    expect(new Date(res.body.game.me.next_play_at).getTime()).toBeGreaterThan(Date.now());
    expect(res.body.game.me.next_milestone.min_points).toBe(300);
    expect(res.body.game.top.map((r) => r.place)).toEqual([1, 2]);
    expect(res.body.game.top[0]).toEqual({ place: 1, username: other.username, points: 500 });
    expect(res.body.top).toBeUndefined();
    expect(res.body.awards).toEqual([]);
    expect(res.body).not.toHaveProperty("gifting_profile_url");
  });

  it("GET /events/:slug before joining has me = null", async () => {
    const event = await createEvent();
    const { agent } = await player();
    const res = await agent.get(`/api/v1/events/${event.slug}`);
    expect(res.status).toBe(200);
    expect(res.body.me).toBeNull();
    expect(res.body.game.me).toBeNull();
  });

  it("a top list size of 0 shows no list", async () => {
    const event = await createEvent({ top_list_size: 0 });
    await createParticipant(event.id, (await createUser()).id, { points: 50 });
    const { agent } = await player();
    expect((await agent.get(`/api/v1/events/${event.slug}`)).body.game.top).toEqual([]);
  });

  it("the ranking leaves out banned users and the system account; a banned viewer has no place", async () => {
    const event = await createEvent();
    const banned = await createUser({ is_banned: 1 });
    await createParticipant(event.id, banned.id, { points: 900 });
    await createParticipant(event.id, SYSTEM_USER_ID, { points: 800 });
    const { user, agent } = await joined(event);
    await setPoints(event.id, user.id, 10);
    const res = await agent.get(`/api/v1/events/${event.slug}`);
    expect(res.body.game.top.map((r) => r.username)).toEqual([user.username]);
    expect(res.body.game.me.place).toBe(1);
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
      await createEvent({ starts_at: new Date(t - 9000), ends_at: new Date(t - 5000), claim_ends_at: new Date(t - 1000), awards_fixed_at: new Date(t - 4000) }),
    ];
    for (const e of events) {
      const res = await agent.get(`/api/v1/events/${e.slug}`);
      expect(res.status).toBe(404);
      expect(res.body.error).toBe("Событие не найдено");
    }
    expect((await agent.get("/api/v1/events/no-such-event")).status).toBe(404);
  });

  it("a miss is not cached, and a slug that cannot exist is 404 without a lookup", async () => {
    const { agent } = await player();
    expect((await agent.get("/api/v1/events/later-event")).status).toBe(404);
    // Created right after the miss, with no cache clear: found at once, so the miss was never stored.
    await createEvent({ slug: "later-event" });
    expect((await agent.get("/api/v1/events/later-event")).status).toBe(200);
    for (const slug of ["UPPER", "x".repeat(200), "a_b"]) expect((await agent.get(`/api/v1/events/${slug}`)).status).toBe(404);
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
    expect(pageA.body.game.top.map((r) => r.username)).toEqual([user.username]);
  });

  it("an idempotency_key that is not a uuid is refused", async () => {
    const event = await createEvent();
    const { agent } = await joined(event);
    const res = await agent.post(`/api/v1/events/${event.slug}/act`).send({ idempotency_key: "x" });
    expect(res.status).toBe(400);
  });
});
