import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, disconnectDb, authenticatedAgent, request, getTestPrisma } from "../helpers.js";
import {
  setCampaign,
  forceCampaignOutcome,
  createCampaignUser,
  createCampaignPlays,
} from "../fixtures/index.js";
import { broadcast } from "../../src/sse.js";
import { sendCampaignAdminAlert, sendCampaignUserEmail } from "../../src/email.js";
import { clearLeaderboardCache } from "../../src/helpers/campaigns.js";

const prisma = getTestPrisma();
const ID64 = "76561197960287930";
const GAME = "https://store.steampowered.com/app/1145360/Hades/";
const BASE = "/api/v1/campaigns/winter-2026";

async function spin(user) {
  return (await authenticatedAgent(user)).post(`${BASE}/play`);
}

describe("Winter Sale Wheel API", () => {
  let campaign;

  beforeEach(async () => {
    await cleanDb();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    // A claim save looks the game up on Steam in the background; tests never reach the real store.
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
    clearLeaderboardCache();
    campaign = await setCampaign("playing");
  });

  afterAll(async () => {
    await cleanDb();
    await setCampaign("playing");
    await disconnectDb();
  });

  /* ─────────────────────────────── US1: GET ─────────────────────────────── */

  describe("shared campaign data", () => {
    it("401 for guests on every campaign endpoint", async () => {
      const r = await request();
      for (const path of ["/api/v1/campaigns/current", BASE, `${BASE}/leaderboard`, `${BASE}/me`]) {
        expect((await r.get(path)).status).toBe(401);
      }
    });

    it("current campaign: setup and drawing odds, never raw weights", async () => {
      const user = await createCampaignUser(campaign);
      const res = await (await authenticatedAgent(user)).get("/api/v1/campaigns/current");
      expect(res.status).toBe(200);
      expect(res.body.campaign).toMatchObject({ slug: "winter-2026", mechanic: "wheel", phase: "playing", grandPrizeCapEur: 100 });
      expect(res.body.campaign.outcomes.map((o) => o.chancePercent)).toEqual([29.1, 25, 18, 12, 8, 5, 2, 0.7, 0.2]);
      expect(res.body.campaign.tiers.map((t) => t.capEur)).toEqual([5, 15, 30]);
      expect(JSON.stringify(res.body)).not.toContain("weight");
    });

    it("by slug returns the same data; an unknown slug is 404", async () => {
      const agent = await authenticatedAgent(await createCampaignUser(campaign));
      expect((await agent.get(BASE)).body.campaign.slug).toBe("winter-2026");
      expect((await agent.get("/api/v1/campaigns/nope")).status).toBe(404);
    });

    it("current is null when the campaign is far in the future or long closed", async () => {
      const agent = await authenticatedAgent(await createCampaignUser(campaign));
      const day = 864e5;
      await setCampaign("before", { play_starts_at: new Date(Date.now() + 20 * day) });
      expect((await agent.get("/api/v1/campaigns/current")).body).toEqual({ campaign: null });
      await setCampaign("closed", { sale_ends_at: new Date(Date.now() - 20 * day) });
      expect((await agent.get("/api/v1/campaigns/current")).body).toEqual({ campaign: null });
    });

    it("keeps a recently closed campaign visible read-only", async () => {
      const agent = await authenticatedAgent(await createCampaignUser(campaign));
      await setCampaign("closed");
      expect((await agent.get("/api/v1/campaigns/current")).body.campaign.phase).toBe("closed");
    });
  });

  describe("GET /campaigns/:slug/me", () => {
    it("reports only what the page needs: points, tiers, play state — no per-play history", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [100, 250]);
      const res = await (await authenticatedAgent(user)).get(`${BASE}/me`);
      expect(res.body).toMatchObject({
        eligibility: { eligible: true },
        points: 350,
        playedToday: false,
        nextPlayAt: null,
        currentTier: { threshold: 300, capEur: 5 },
        nextTier: { threshold: 500, pointsAway: 150 },
        rank: 1,
        claim: null,
      });
      expect(res.body).not.toHaveProperty("history");
    });
  });

  /* ────────────────────────────── US1: spin ────────────────────────────── */

  describe("POST /campaigns/:slug/play", () => {
    it("401 for guests", async () => {
      const res = await (await request()).post(`${BASE}/play`);
      expect(res.status).toBe(401);
    });

    it("records one spin, snapshots the Steam link and returns the result", async () => {
      const user = await createCampaignUser(campaign, { steamUrl: `https://steamcommunity.com/profiles/${ID64}` });
      const res = await spin(user);
      expect(res.status).toBe(200);
      const outcome = campaign.outcomes.find((s) => s.position === res.body.outcomePosition);
      expect(res.body).toMatchObject({ points: outcome.points, label: outcome.label, total: outcome.points });
      expect(res.body.nextPlayAt).toEqual(expect.any(String));

      const participant = await prisma.campaignParticipant.findFirst({ where: { user_id: user.id } });
      expect(participant).toMatchObject({ steam_url: `https://steamcommunity.com/profiles/${ID64}`, steam_key: ID64 });
      expect(await prisma.campaignPlay.count({ where: { user_id: user.id } })).toBe(1);
    });

    it("parallel spins on the same day give exactly one 200 and one 409", async () => {
      const user = await createCampaignUser(campaign);
      const agent = await authenticatedAgent(user);
      const results = await Promise.all([agent.post(`${BASE}/play`), agent.post(`${BASE}/play`)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const conflict = results.find((r) => r.status === 409);
      expect(conflict.body.code).toBe("already_played");
      expect(conflict.body.nextPlayAt).toEqual(expect.any(String));
      expect(await prisma.campaignPlay.count({ where: { user_id: user.id } })).toBe(1);
    });

    it("plays_per_day allows that many spins a day, also under parallel requests", async () => {
      campaign = await setCampaign("playing", { plays_per_day: 2 });
      const user = await createCampaignUser(campaign);
      const agent = await authenticatedAgent(user);
      const results = await Promise.all(Array.from({ length: 6 }, () => agent.post(`${BASE}/play`)));
      expect(results.map((r) => r.status).sort()).toEqual([200, 200, 409, 409, 409, 409]);
      expect(results.find((r) => r.status === 409).body.error).toMatch(/^Вращения на сегодня закончились/);
      expect(await prisma.campaignPlay.count({ where: { user_id: user.id } })).toBe(2);
      expect((await agent.get(`${BASE}/me`)).body.playedToday).toBe(true);
    });

    it("the first of two daily spins promises no next day yet", async () => {
      campaign = await setCampaign("playing", { plays_per_day: 2 });
      const agent = await authenticatedAgent(await createCampaignUser(campaign));
      const first = await agent.post(`${BASE}/play`);
      expect(first.body.nextPlayAt).toBeNull();
      expect((await agent.get(`${BASE}/me`)).body.playedToday).toBe(false);
    });

    it("spins on previous days add up", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [30, 50], { participantSteamUrl: null });
      const res = await spin(user);
      expect(res.status).toBe(200);
      expect(res.body.total).toBe(80 + res.body.points);
    });

    it("announces a crossed milestone", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [290], { participantSteamUrl: null });
      const res = await spin(user);
      expect(res.body.unlockedTier).toEqual({ threshold: 300, capEur: 5 });
    });

    it("423 before the start and after the spin window", async () => {
      const user = await createCampaignUser(campaign);
      const agent = await authenticatedAgent(user);
      await setCampaign("before");
      expect((await agent.post(`${BASE}/play`)).body.code).toBe("window_closed");
      await setCampaign("locked");
      const res = await agent.post(`${BASE}/play`);
      expect(res.status).toBe(423);
      expect(res.body.code).toBe("window_closed");
    });

    it("a jackpot is broadcast site-wide and alerts the admin", async () => {
      await forceCampaignOutcome(campaign, 7);
      const user = await createCampaignUser(campaign);
      const res = await spin(user);
      expect(res.body).toMatchObject({ isJackpot: true, points: 500, label: "Джекпот" });
      await vi.waitFor(() =>
        expect(broadcast).toHaveBeenCalledWith("campaign_jackpot", { username: user.username, points: 500, label: "Джекпот" })
      );
      await vi.waitFor(() => expect(sendCampaignAdminAlert).toHaveBeenCalledWith(
        expect.stringContaining(user.username), expect.any(Array), expect.stringContaining("/admin/resources/CampaignPlay/")
      ));
    });
  });

  /* ───────────────────────── US4: eligibility & abuse ───────────────────────── */

  describe("eligibility and abuse protection", () => {
    it("refuses a banned user (banned while logged in)", async () => {
      const user = await createCampaignUser(campaign);
      const agent = await authenticatedAgent(user);
      await prisma.user.update({ where: { id: user.id }, data: { is_banned: 1 } });
      const res = await agent.post(`${BASE}/play`);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: "not_eligible", reason: "banned" });
    });

    it.each([
      ["registered_after_cutoff", { registeredAt: new Date() }],
      ["no_shout_before_cutoff", { withShout: false }],
      ["no_shout_before_cutoff", { shoutDeleted: true }],
      ["no_steam_link", { steamUrl: null }],
    ])("refuses %s", async (reason, opts) => {
      const user = await createCampaignUser(campaign, opts);
      const res = await spin(user);
      expect(res.status).toBe(403);
      expect(res.body).toMatchObject({ code: "not_eligible", reason });
      expect(res.body.error).toMatch(/[А-Яа-я]/);
    });

    it("a user banned after their first spin cannot spin again", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [10]);
      const agent = await authenticatedAgent(user);
      await prisma.user.update({ where: { id: user.id }, data: { is_banned: 1 } });
      const res = await agent.post(`${BASE}/play`);
      expect(res.status).toBe(403);
      expect(res.body.reason).toBe("banned");
    });

    it("re-checks the shout rule on every page load", async () => {
      const user = await createCampaignUser(campaign);
      const agent = await authenticatedAgent(user);
      expect((await agent.get(`${BASE}/me`)).body.eligibility).toEqual({ eligible: true });
      await prisma.shout.updateMany({ where: { user_id: user.id }, data: { is_deleted: 1 } });
      expect((await agent.get(`${BASE}/me`)).body.eligibility).toEqual({ eligible: false, reason: "no_shout_before_cutoff" });
    });

    it("one Steam account per campaign, even via a vanity /id/ alias", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        text: async () => `<profile><steamID64>${ID64}</steamID64></profile>`,
      }));
      const first = await createCampaignUser(campaign, { steamUrl: `https://steamcommunity.com/profiles/${ID64}` });
      const second = await createCampaignUser(campaign, { steamUrl: "https://steamcommunity.com/id/sameperson" });
      expect((await spin(first)).status).toBe(200);
      const res = await spin(second);
      expect(res.status).toBe(403);
      expect(res.body.code).toBe("steam_account_taken");
      expect(await prisma.campaignPlay.count({ where: { user_id: second.id } })).toBe(0);
    });

    it("accounts_per_steam lets that many accounts share one Steam account", async () => {
      campaign = await setCampaign("playing", { accounts_per_steam: 2 });
      const users = [];
      for (let i = 0; i < 3; i++) users.push(await createCampaignUser(campaign, { steamUrl: `https://steamcommunity.com/profiles/${ID64}` }));
      expect((await spin(users[0])).status).toBe(200);
      expect((await spin(users[1])).status).toBe(200);
      const third = await spin(users[2]);
      expect(third.status).toBe(403);
      expect(third.body.code).toBe("steam_account_taken");
    });

    it("stores no IP address and raises no IP flags (GDPR)", async () => {
      const a = await createCampaignUser(campaign);
      const b = await createCampaignUser(campaign);
      expect((await spin(a)).status).toBe(200);
      expect((await spin(b)).status).toBe(200);
      const play = await prisma.campaignPlay.findFirst({ where: { user_id: a.id } });
      expect(Object.keys(play)).not.toContain("ip");
      expect(await prisma.campaignFlag.count()).toBe(0);
    });
  });

  /* ────────────────────────────── US2: claim ────────────────────────────── */

  describe("PUT /campaigns/:slug/claim", () => {
    async function claimAs(user, steamAppUrl = GAME) {
      return (await authenticatedAgent(user)).put(`${BASE}/claim`).send({ steamAppUrl });
    }

    it("401 for guests", async () => {
      const res = await (await request()).put(`${BASE}/claim`).send({ steamAppUrl: GAME });
      expect(res.status).toBe(401);
    });

    it.each([
      "http://store.steampowered.com/app/10/",
      "https://store.steampowered.com.evil.com/app/10/",
      "https://store.steampowered.com/sub/10/",
      "https://store.steampowered.com/app/abc/",
      "не ссылка",
    ])("400 invalid_store_url for %s", async (url) => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [300]);
      const res = await claimAs(user, url);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe("invalid_store_url");
    });

    it("a changed game drops the old name and price and fetches the new ones from Steam", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [300]);
      expect((await claimAs(user, "https://store.steampowered.com/app/10/")).status).toBe(200);
      await prisma.campaignClaim.updateMany({
        where: { user_id: user.id },
        data: { steam_app_name: "Counter-Strike", price_cents: 819, price_currency: "EUR", price_checked_at: new Date() },
      });

      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ 20: { data: { name: "Team Fortress Classic", price_overview: { final: 499, currency: "EUR" } } } }),
      }));
      expect((await claimAs(user, "https://store.steampowered.com/app/20/")).status).toBe(200);
      await vi.waitFor(async () => {
        expect(await prisma.campaignClaim.findFirst({ where: { user_id: user.id } })).toMatchObject({
          steam_app_id: 20,
          steam_app_name: "Team Fortress Classic",
          price_cents: 499,
        });
      });
    });

    it("keeps the checked name and price when the same game is saved again", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [300]);
      expect((await claimAs(user, "https://store.steampowered.com/app/10/")).status).toBe(200);
      await prisma.campaignClaim.updateMany({ where: { user_id: user.id }, data: { steam_app_name: "Counter-Strike", price_cents: 819 } });
      expect((await claimAs(user, "https://store.steampowered.com/app/10/")).status).toBe(200);
      expect(await prisma.campaignClaim.findFirst({ where: { user_id: user.id } })).toMatchObject({ steam_app_name: "Counter-Strike", price_cents: 819 });
    });

    it("409 below 300 points", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [290]);
      const res = await claimAs(user);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe("no_tier");
    });

    it("saves a canonical store URL and emails the owner", async () => {
      const user = await createCampaignUser(campaign, { email: "player@test.local" });
      await createCampaignPlays(campaign, user.id, [320]);
      const res = await claimAs(user);
      expect(res.status).toBe(200);
      expect(res.body.claim).toMatchObject({
        status: "open",
        steamAppUrl: "https://store.steampowered.com/app/1145360/",
        tierCapEur: 5,
        canEditGame: true,
      });
      expect(sendCampaignUserEmail).toHaveBeenCalledWith("player@test.local", "claim_saved", expect.any(Array));
    });

    it("parallel first saves (double click) all succeed and leave one claim", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [320]);
      const agent = await authenticatedAgent(user);
      const results = await Promise.all(
        [10, 20, 30, 40, 50].map((id) => agent.put(`${BASE}/claim`).send({ steamAppUrl: `https://store.steampowered.com/app/${id}/` }))
      );
      expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200]);
      expect(await getTestPrisma().campaignClaim.count({ where: { user_id: user.id } })).toBe(1);
    });

    it("a finished claim allows a new one only while claims_per_user is not used up", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [320]);
      expect((await claimAs(user)).status).toBe(200);
      await prisma.campaignClaim.updateMany({ where: { user_id: user.id }, data: { status: "forfeited" } });

      const refused = await claimAs(user, "https://store.steampowered.com/app/10/");
      expect(refused.status).toBe(423);

      campaign = await setCampaign("playing", { claims_per_user: 2 });
      const second = await claimAs(user, "https://store.steampowered.com/app/10/");
      expect(second.status).toBe(200);
      expect(second.body.claim).toMatchObject({ status: "open" });
      expect(await prisma.campaignClaim.count({ where: { user_id: user.id } })).toBe(2);
    });

    it("before the lock the claim's tier follows current points", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [450]);
      await claimAs(user);
      const agent = await authenticatedAgent(user);
      expect((await agent.get(`${BASE}/me`)).body.claim.tierCapEur).toBe(5);
      await createCampaignPlays(campaign, user.id, [0, 70], { participantSteamUrl: null });
      expect((await agent.get(`${BASE}/me`)).body.claim.tierCapEur).toBe(15);
    });

    it("no claim creation after the lock", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [600]);
      await setCampaign("locked");
      const res = await claimAs(user);
      expect(res.status).toBe(423);
      expect(res.body.code).toBe("deadline_passed");
    });

    it("a locked claim is editable until the choice deadline only", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [600]);
      campaign = await setCampaign("locked");
      await prisma.campaignClaim.create({
        data: { campaign_id: campaign.id, user_id: user.id, status: "locked", tier_id: campaign.tiers[1].id },
      });
      expect((await claimAs(user)).status).toBe(200);
      await setCampaign("locked", { choice_deadline_at: new Date(Date.now() - 60_000) });
      expect((await claimAs(user)).status).toBe(423);
    });

    it("a sent-back claim re-picks into locked and alerts the admin, until the re-pick deadline", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [600]);
      campaign = await setCampaign("locked", { choice_deadline_at: new Date(Date.now() - 60_000) });
      await prisma.campaignClaim.create({
        data: { campaign_id: campaign.id, user_id: user.id, status: "sent_back", tier_id: campaign.tiers[1].id, reason: "Нет в регионе" },
      });
      const res = await claimAs(user);
      expect(res.status).toBe(200);
      expect(res.body.claim).toMatchObject({ status: "locked", reason: null });
      expect(sendCampaignAdminAlert).toHaveBeenCalledWith(
        expect.stringContaining("Новая игра после возврата"), expect.any(Array), expect.any(String)
      );

      await prisma.campaignClaim.updateMany({ where: { user_id: user.id }, data: { status: "sent_back" } });
      await setCampaign("locked", {
        choice_deadline_at: new Date(Date.now() - 120_000),
        repick_deadline_at: new Date(Date.now() - 60_000),
      });
      expect((await claimAs(user)).status).toBe(423);
    });
  });

  /* ─────────────────────────── US5: leaderboard ─────────────────────────── */

  describe("leaderboard", () => {
    it("top 10 by points, ties to the earlier total, banned excluded, no private fields", async () => {
      const users = [];
      for (let i = 0; i < 12; i++) users.push(await createCampaignUser(campaign));
      for (let i = 0; i < 12; i++) await createCampaignPlays(campaign, users[i].id, [(i + 1) * 10]);
      // users[10] and users[11] tie at 200 later on; users[11] reaches it a day earlier.
      await createCampaignPlays(campaign, users[10].id, [0, 0, 90], { participantSteamUrl: null });
      await createCampaignPlays(campaign, users[11].id, [0, 80], { participantSteamUrl: null });
      const banned = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, banned.id, [5000]);
      await prisma.user.update({ where: { id: banned.id }, data: { is_banned: 1 } });

      const res = await (await authenticatedAgent(users[0])).get(`${BASE}/leaderboard`);
      const board = res.body.leaderboard;
      expect(board).toHaveLength(10);
      expect(board.map((r) => r.username)).not.toContain(banned.username);
      expect(board[0]).toEqual({ rank: 1, username: users[11].username, points: 200 });
      expect(board[1]).toEqual({ rank: 2, username: users[10].username, points: 200 });
      expect(Object.keys(board[0]).sort()).toEqual(["points", "rank", "username"]);
    });
  });
});
