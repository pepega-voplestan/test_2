import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, disconnectDb, authenticatedAgent, request, getTestPrisma } from "../helpers.js";
import { createUser, createSocial } from "../fixtures/index.js";

vi.mock("../../src/helpers/socials.js", async (importOriginal) => {
  const actual = await importOriginal();
  return {
    ...actual,
    resolveSocialDisplay: vi.fn((_type, url) => {
      // Return URL-extracted display synchronously to avoid external API calls
      return Promise.resolve(actual.extractSocialDisplay(_type, url));
    }),
  };
});

describe("Socials", () => {
  beforeEach(async () => {
    await cleanDb();
    vi.clearAllMocks();
  });
  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  describe("GET /users/:id/socials", () => {
    it("returns empty list for user with no socials", async () => {
      const user = await createUser();
      const res = await (await request()).get(`/api/v1/users/${user.id}/socials`);
      expect(res.status).toBe(200);
      expect(res.body.socials).toEqual([]);
    });

    it("returns user socials with display_name field", async () => {
      const user = await createUser();
      await createSocial({ userId: user.id, type: "steam", url: "https://steamcommunity.com/id/FlameInTheDark", display_name: "FlameInTheDark" });
      await createSocial({ userId: user.id, type: "telegram", url: "https://t.me/testuser", display_name: "testuser" });

      const res = await (await request()).get(`/api/v1/users/${user.id}/socials`);
      expect(res.status).toBe(200);
      expect(res.body.socials).toHaveLength(2);
      expect(res.body.socials[0]).toMatchObject({
        type: "steam",
        url: "https://steamcommunity.com/id/FlameInTheDark",
        display_name: "FlameInTheDark",
      });
      expect(res.body.socials[1]).toMatchObject({
        type: "telegram",
        display_name: "testuser",
      });
    });
  });

  describe("POST /users/:id/socials", () => {
    it("adds a social", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/TestUser" });

      expect(res.status).toBe(201);
      expect(res.body.social).toMatchObject({
        type: "steam",
        url: "https://steamcommunity.com/id/TestUser",
        display_name: "TestUser",
      });
    });

    it("normalizes URLs", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/TestUser/" });

      expect(res.status).toBe(201);
      expect(res.body.social.url).toBe("https://steamcommunity.com/id/TestUser");
    });

    it("accepts bare username via preprocessInput", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "x", url: "testhandle" });

      expect(res.status).toBe(201);
      expect(res.body.social).toMatchObject({
        type: "x",
        url: "https://x.com/testhandle",
        display_name: "testhandle",
      });
    });

    it("normalizes twitter.com to x.com", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "x", url: "https://twitter.com/testhandle" });

      expect(res.status).toBe(201);
      expect(res.body.social.url).toBe("https://x.com/testhandle");
    });

    it("returns 401 when not authenticated", async () => {
      const user = await createUser();
      const res = await (await request())
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/Test" });
      expect(res.status).toBe(401);
    });

    it("returns 403 when modifying another user", async () => {
      const user = await createUser();
      const other = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${other.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/Test" });
      expect(res.status).toBe(403);
    });

    it("rejects invalid platform type", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "tiktok", url: "https://tiktok.com/@user" });
      expect(res.status).toBe(400);
    });

    it("rejects URL for wrong platform", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://t.me/testuser" });
      expect(res.status).toBe(400);
    });

    it("rejects bare steam username (URL only)", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "FlameInTheDark" });
      expect(res.status).toBe(400);
    });

    it("accepts epicgames username as plain text", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "epicgames", url: "TestPlayer" });

      expect(res.status).toBe(201);
      expect(res.body.social).toMatchObject({
        type: "epicgames",
        url: "",
        display_name: "TestPlayer",
      });
    });

    it("accepts discord username#number format", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "discord", url: "cooluser#1234" });

      expect(res.status).toBe(201);
      expect(res.body.social).toMatchObject({
        type: "discord",
        url: "",
        display_name: "cooluser#1234",
      });
    });

    it("accepts discord username without discriminator (new format)", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "discord", url: "cooluser" });
      expect(res.status).toBe(201);
      expect(res.body.social.display_name).toBe("cooluser");
    });

    it("rejects duplicate social type", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/Test1" })
        .expect(201);

      const res = await agent
        .post(`/api/v1/users/${user.id}/socials`)
        .send({ type: "steam", url: "https://steamcommunity.com/id/Test2" });
      expect(res.status).toBe(409);
    });
  });

  describe("PUT /users/:id/socials/:type", () => {
    it("updates a social URL", async () => {
      const user = await createUser();
      await createSocial({ userId: user.id, type: "steam", url: "https://steamcommunity.com/id/OldName", display_name: "OldName" });
      const agent = await authenticatedAgent(user);

      const res = await agent
        .put(`/api/v1/users/${user.id}/socials/steam`)
        .send({ url: "https://steamcommunity.com/id/NewName" });

      expect(res.status).toBe(200);
      expect(res.body.social).toMatchObject({
        type: "steam",
        url: "https://steamcommunity.com/id/NewName",
        display_name: "NewName",
      });
    });

    it("returns 404 if social does not exist", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent
        .put(`/api/v1/users/${user.id}/socials/steam`)
        .send({ url: "https://steamcommunity.com/id/Test" });
      expect(res.status).toBe(404);
    });

    it("returns 403 when modifying another user", async () => {
      const user = await createUser();
      const other = await createUser();
      await createSocial({ userId: other.id, type: "steam", url: "https://steamcommunity.com/id/Test" });
      const agent = await authenticatedAgent(user);

      const res = await agent
        .put(`/api/v1/users/${other.id}/socials/steam`)
        .send({ url: "https://steamcommunity.com/id/Hacked" });
      expect(res.status).toBe(403);
    });

    it("rejects invalid URL for platform", async () => {
      const user = await createUser();
      await createSocial({ userId: user.id, type: "steam", url: "https://steamcommunity.com/id/Test" });
      const agent = await authenticatedAgent(user);

      const res = await agent
        .put(`/api/v1/users/${user.id}/socials/steam`)
        .send({ url: "https://t.me/wrongplatform" });
      expect(res.status).toBe(400);
    });
  });

  describe("DELETE /users/:id/socials/:type", () => {
    it("deletes a social", async () => {
      const user = await createUser();
      await createSocial({ userId: user.id, type: "steam", url: "https://steamcommunity.com/id/Test" });
      const agent = await authenticatedAgent(user);

      const res = await agent.delete(`/api/v1/users/${user.id}/socials/steam`);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ ok: true });

      // Verify it's gone
      const listRes = await (await request()).get(`/api/v1/users/${user.id}/socials`);
      expect(listRes.body.socials).toHaveLength(0);
    });

    it("returns 404 if social does not exist", async () => {
      const user = await createUser();
      const agent = await authenticatedAgent(user);

      const res = await agent.delete(`/api/v1/users/${user.id}/socials/steam`);
      expect(res.status).toBe(404);
    });

    it("returns 403 when deleting another user's social", async () => {
      const user = await createUser();
      const other = await createUser();
      await createSocial({ userId: other.id, type: "steam", url: "https://steamcommunity.com/id/Test" });
      const agent = await authenticatedAgent(user);

      const res = await agent.delete(`/api/v1/users/${other.id}/socials/steam`);
      expect(res.status).toBe(403);
    });
  });
});

describe("Socials — Steam link changes during the Winter Sale Wheel", () => {
  let campaign;
  const OLD = "https://steamcommunity.com/profiles/76561197960287930";
  const NEW = "https://steamcommunity.com/profiles/76561197960287931";

  beforeEach(async () => {
    await cleanDb();
    vi.clearAllMocks();
    const { setCampaign } = await import("../fixtures/index.js");
    campaign = await setCampaign("playing");
  });

  async function participant() {
    const { createCampaignUser, createCampaignPlays } = await import("../fixtures/index.js");
    const user = await createCampaignUser(campaign, { steamUrl: OLD, email: "p@test.local" });
    await createCampaignPlays(campaign, user.id, [10], { participantSteamUrl: OLD });
    return user;
  }

  it("changing the Steam link creates a pending request and keeps the gift target", async () => {
    const { sendCampaignAdminAlert, sendCampaignUserEmail } = await import("../../src/email.js");
    const user = await participant();
    const res = await (await authenticatedAgent(user)).put(`/api/v1/users/${user.id}/socials/steam`).send({ url: NEW });
    expect(res.status).toBe(200);

    const prisma = getTestPrisma();
    const requests = await prisma.steamLinkChangeRequest.findMany({ where: { user_id: user.id } });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ status: "pending", old_url: OLD, new_url: NEW });
    const p = await prisma.campaignParticipant.findFirst({ where: { user_id: user.id } });
    expect(p.steam_url).toBe(OLD);
    expect(sendCampaignAdminAlert).toHaveBeenCalledWith(expect.stringContaining("Запрос смены Steam"), expect.any(Array), expect.any(String));
    expect(sendCampaignUserEmail).toHaveBeenCalledWith("p@test.local", "steam_changed", expect.any(Array));
  });

  it("deleting the Steam link is also a pending change, and the profile edit still succeeds", async () => {
    const user = await participant();
    const res = await (await authenticatedAgent(user)).delete(`/api/v1/users/${user.id}/socials/steam`);
    expect(res.status).toBe(200);
    const requests = await getTestPrisma().steamLinkChangeRequest.findMany({ where: { user_id: user.id } });
    expect(requests).toMatchObject([{ new_url: null, status: "pending" }]);
  });

  it("changing back to the recorded link withdraws the pending request", async () => {
    const user = await participant();
    const agent = await authenticatedAgent(user);
    await agent.put(`/api/v1/users/${user.id}/socials/steam`).send({ url: NEW });
    await agent.put(`/api/v1/users/${user.id}/socials/steam`).send({ url: OLD });
    const requests = await getTestPrisma().steamLinkChangeRequest.findMany({ where: { user_id: user.id } });
    expect(requests).toMatchObject([{ new_url: NEW, status: "withdrawn" }]);
  });

  it("a non-participant's Steam change creates no request", async () => {
    const user = await createUser();
    await createSocial({ userId: user.id, type: "steam", url: OLD });
    await (await authenticatedAgent(user)).put(`/api/v1/users/${user.id}/socials/steam`).send({ url: NEW });
    expect(await getTestPrisma().steamLinkChangeRequest.count()).toBe(0);
  });

  it("the profile edit succeeds even when the mails fail", async () => {
    const { sendCampaignAdminAlert } = await import("../../src/email.js");
    sendCampaignAdminAlert.mockResolvedValueOnce(false);
    const user = await participant();
    const res = await (await authenticatedAgent(user)).put(`/api/v1/users/${user.id}/socials/steam`).send({ url: NEW });
    expect(res.status).toBe(200);
  });
});
