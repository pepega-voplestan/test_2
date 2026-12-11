import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import { cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { setCampaign, createCampaignUser, createCampaignPlays } from "../fixtures/index.js";
import { broadcastToUser } from "../../src/sse.js";
import { transition } from "../../src/helpers/campaign-claims.js";
import { SYSTEM_USER_ID } from "../../src/helpers/system-user.js";
import {
  checkPrice,
  markProfileChecked,
  deliver,
  sendBack,
  handOverGrandPrize,
  approveSteamChange,
  rejectSteamChange,
  resolveFlag,
  settingsEditBlocker,
  auditSettingsEdit,
  campaignOverview,
  checkAllPrices,
  decorateClaims,
} from "../../src/admin-campaign-actions.js";

const prisma = getTestPrisma();
const ADMIN = "admin@test.local";
const ID64 = (n) => `7656119796028${String(n).padStart(4, "0")}`;

describe("Winter Sale Wheel admin actions", () => {
  let campaign;

  beforeEach(async () => {
    await cleanDb();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
    campaign = await setCampaign("locked");
  });

  afterAll(async () => {
    await cleanDb();
    await setCampaign("playing");
    await disconnectDb();
  });

  async function lockedClaim({ tierIndex = 0, game = true, grand = false, banned = false } = {}) {
    const user = await createCampaignUser(campaign, { banned });
    await createCampaignPlays(campaign, user.id, [campaign.tiers[tierIndex].threshold]);
    return prisma.campaignClaim.create({
      data: {
        campaign_id: campaign.id,
        user_id: user.id,
        status: "locked",
        tier_id: campaign.tiers[tierIndex].id,
        is_grand_prize: grand,
        steam_url: `https://steamcommunity.com/profiles/${user.id}`,
        ...(game ? { steam_app_id: 1145360, steam_app_url: "https://store.steampowered.com/app/1145360/" } : {}),
      },
    });
  }

  const auditFor = (targetId) => prisma.campaignAuditLog.findMany({ where: { target_id: targetId } });

  /* ─────────────────────────────── «Вручено» ─────────────────────────────── */

  describe("deliver", () => {
    it("delivers a 5 € claim, notifies the owner with a null actor and audits it", async () => {
      const claim = await lockedClaim();
      const result = await deliver({ claimId: claim.id, admin: ADMIN }, prisma);
      expect(result.ok).toBe(true);
      expect((await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).status).toBe("delivered");
      const n = await prisma.notification.findFirst({ where: { user_id: claim.user_id } });
      expect(n).toMatchObject({ type: "campaign_claim_delivered", actor_id: SYSTEM_USER_ID });
      expect(broadcastToUser).toHaveBeenCalledWith(claim.user_id, "notification", expect.objectContaining({
        actor: { id: SYSTEM_USER_ID, name: "Администрация", avatar: "/favicon.svg" },
      }));
      expect(await auditFor(claim.id)).toMatchObject([{ action: "claim.deliver", actor: ADMIN }]);
    });

    it("requires a game", async () => {
      const claim = await lockedClaim({ game: false });
      expect((await deliver({ claimId: claim.id, admin: ADMIN }, prisma)).ok).toBe(false);
    });

    it("requires the profile check for 30 € and the grand prize", async () => {
      const large = await lockedClaim({ tierIndex: 2 });
      const grand = await lockedClaim({ grand: true });
      expect((await deliver({ claimId: large.id, admin: ADMIN }, prisma)).message).toMatch(/проверку профиля/);
      expect((await deliver({ claimId: grand.id, admin: ADMIN }, prisma)).message).toMatch(/проверку профиля/);
      await markProfileChecked({ claimId: large.id, admin: ADMIN }, prisma);
      expect((await deliver({ claimId: large.id, admin: ADMIN }, prisma)).ok).toBe(true);
    });

    it("is refused for a banned owner (void claim)", async () => {
      const claim = await lockedClaim({ banned: true });
      const result = await deliver({ claimId: claim.id, admin: ADMIN }, prisma);
      expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/заблокирован/) });
      expect((await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).status).toBe("locked");
    });

    it("a delivered claim is final", async () => {
      const claim = await lockedClaim();
      await deliver({ claimId: claim.id, admin: ADMIN }, prisma);
      expect((await sendBack({ claimId: claim.id, admin: ADMIN, reason: "x" }, prisma)).ok).toBe(false);
      expect((await deliver({ claimId: claim.id, admin: ADMIN }, prisma)).ok).toBe(false);
      expect((await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).status).toBe("delivered");
    });
  });

  /* ─────────────────────────────── «Вернуть» ─────────────────────────────── */

  describe("sendBack", () => {
    it("requires a reason, then stores it, notifies and audits", async () => {
      const claim = await lockedClaim();
      expect((await sendBack({ claimId: claim.id, admin: ADMIN, reason: "  " }, prisma)).message).toMatch(/причину/);
      expect((await sendBack({ claimId: claim.id, admin: ADMIN, reason: "Игра недоступна в вашем регионе" }, prisma)).ok).toBe(true);
      expect(await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).toMatchObject({
        status: "sent_back",
        reason: "Игра недоступна в вашем регионе",
      });
      expect(await prisma.notification.findFirst({ where: { user_id: claim.user_id } })).toMatchObject({
        type: "campaign_claim_sent_back",
        actor_id: SYSTEM_USER_ID,
      });
      expect((await auditFor(claim.id)).map((a) => a.action)).toEqual(["claim.send_back"]);
    });

    it("works before the lock too, and the re-pick returns the claim to open", async () => {
      const user = await createCampaignUser(campaign);
      await createCampaignPlays(campaign, user.id, [320]);
      const claim = await prisma.campaignClaim.create({
        data: { campaign_id: campaign.id, user_id: user.id, status: "open", steam_app_id: 10, steam_app_url: "https://store.steampowered.com/app/10/" },
      });
      expect((await sendBack({ claimId: claim.id, admin: ADMIN, reason: "Дороже 5 €" }, prisma)).ok).toBe(true);
      expect((await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).status).toBe("sent_back");
      const repicked = await transition(prisma, await prisma.campaignClaim.findUnique({ where: { id: claim.id } }), "repick");
      expect(repicked.status).toBe("open");
    });
  });

  /* ─────────────────────────────── price check ─────────────────────────────── */

  describe("checkPrice", () => {
    it("stores the EUR price and flags it over the cap", async () => {
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ 1145360: { data: { name: "Hades", price_overview: { currency: "EUR", final: 1249 } } } }),
      }));
      const claim = await lockedClaim();
      const result = await checkPrice({ claimId: claim.id, admin: ADMIN }, prisma);
      expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/выше лимита/) });
      expect(await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).toMatchObject({ price_cents: 1249, price_currency: "EUR", steam_app_name: "Hades" });
    });

    it("«Проверить цены у всех» fetches each game once and fills every open claim", async () => {
      const fetchMock = vi.fn(async (url) => {
        const id = Number(new URL(url).searchParams.get("appids"));
        return { ok: true, json: async () => ({ [id]: { data: { name: `Game ${id}`, price_overview: { currency: "EUR", final: id === 1145360 ? 2999 : 299 } } } }) };
      });
      vi.stubGlobal("fetch", fetchMock);
      const a = await lockedClaim();
      const b = await lockedClaim();
      const c = await lockedClaim({ tierIndex: 1 });
      await prisma.campaignClaim.update({ where: { id: c.id }, data: { steam_app_id: 10, steam_app_url: "https://store.steampowered.com/app/10/" } });
      const delivered = await lockedClaim();
      await prisma.campaignClaim.update({ where: { id: delivered.id }, data: { status: "delivered" } });

      const result = await checkAllPrices({ admin: ADMIN, delayMs: 0 }, prisma);
      expect(result).toMatchObject({ ok: true, message: expect.stringContaining("Проверено заявок: 3") });
      expect(result.message).toContain("выше лимита: 2");
      expect(fetchMock).toHaveBeenCalledTimes(2);
      for (const id of [a.id, b.id, c.id]) {
        expect((await prisma.campaignClaim.findUnique({ where: { id } })).price_checked_at).not.toBeNull();
      }
      expect((await prisma.campaignClaim.findUnique({ where: { id: delivered.id } })).price_checked_at).toBeNull();
    });
  });

  /* ─────────────────────────────── grand prize ─────────────────────────────── */

  describe("handOverGrandPrize", () => {
    it("moves the prize to the next-ranked eligible claim and audits it", async () => {
      const top = await lockedClaim({ tierIndex: 2, grand: true });
      await createCampaignPlays(campaign, top.user_id, [500], { participantSteamUrl: null });
      const second = await lockedClaim({ tierIndex: 2 });
      await createCampaignPlays(campaign, second.user_id, [100], { participantSteamUrl: null });
      const third = await lockedClaim({ tierIndex: 1 });

      const result = await handOverGrandPrize({ claimId: top.id, admin: ADMIN }, prisma);
      expect(result.ok).toBe(true);
      const after = await prisma.campaignClaim.findMany({ where: { campaign_id: campaign.id }, orderBy: { created_at: "asc" } });
      expect(after.find((c) => c.id === top.id).is_grand_prize).toBe(false);
      expect(after.find((c) => c.id === second.id).is_grand_prize).toBe(true);
      expect(after.find((c) => c.id === third.id).is_grand_prize).toBe(false);
      expect((await auditFor(top.id)).map((a) => a.action)).toEqual(["grand_prize.handover"]);
    });
  });

  /* ─────────────────────────────── Steam changes ─────────────────────────────── */

  describe("Steam link changes", () => {
    async function participantWithRequest(newUrl) {
      const claim = await lockedClaim();
      const participant = await prisma.campaignParticipant.findFirst({ where: { user_id: claim.user_id } });
      const request = await prisma.steamLinkChangeRequest.create({
        data: { campaign_id: campaign.id, user_id: claim.user_id, old_url: participant.steam_url, new_url: newUrl },
      });
      return { claim, request };
    }

    it("approving updates the snapshot and the non-final claim target", async () => {
      const newUrl = `https://steamcommunity.com/profiles/${ID64(1)}`;
      const { claim, request } = await participantWithRequest(newUrl);
      expect((await approveSteamChange({ requestId: request.id, admin: ADMIN }, prisma)).ok).toBe(true);
      expect(await prisma.campaignParticipant.findFirst({ where: { user_id: claim.user_id } })).toMatchObject({
        steam_url: newUrl,
        steam_key: ID64(1),
      });
      expect((await prisma.campaignClaim.findUnique({ where: { id: claim.id } })).steam_url).toBe(newUrl);
      expect((await prisma.steamLinkChangeRequest.findUnique({ where: { id: request.id } })).status).toBe("approved");
    });

    it("refuses when the new Steam account is already a participant", async () => {
      const other = await lockedClaim();
      await prisma.campaignParticipant.updateMany({ where: { user_id: other.user_id }, data: { steam_key: ID64(2) } });
      const { claim, request } = await participantWithRequest(`https://steamcommunity.com/profiles/${ID64(2)}`);
      expect((await approveSteamChange({ requestId: request.id, admin: ADMIN }, prisma)).ok).toBe(false);
      expect((await prisma.campaignParticipant.findFirst({ where: { user_id: claim.user_id } })).steam_key).not.toBe(ID64(2));
    });

    it("approves a shared Steam account when the event's accounts_per_steam allows it", async () => {
      await prisma.campaign.update({ where: { id: campaign.id }, data: { accounts_per_steam: 2 } });
      const other = await lockedClaim();
      await prisma.campaignParticipant.updateMany({ where: { user_id: other.user_id }, data: { steam_key: ID64(4) } });
      const { request } = await participantWithRequest(`https://steamcommunity.com/profiles/${ID64(4)}`);
      expect((await approveSteamChange({ requestId: request.id, admin: ADMIN }, prisma)).ok).toBe(true);
    });

    it("rejecting keeps the snapshot", async () => {
      const { claim, request } = await participantWithRequest(`https://steamcommunity.com/profiles/${ID64(3)}`);
      const before = await prisma.campaignParticipant.findFirst({ where: { user_id: claim.user_id } });
      expect((await rejectSteamChange({ requestId: request.id, admin: ADMIN }, prisma)).ok).toBe(true);
      expect((await prisma.campaignParticipant.findFirst({ where: { user_id: claim.user_id } })).steam_url).toBe(before.steam_url);
    });
  });

  /* ─────────────────────────────── settings ─────────────────────────────── */

  describe("settings freeze and audit", () => {
    it("edits are allowed before the start and refused after", async () => {
      const before = await setCampaign("before");
      expect(await settingsEditBlocker({ campaignId: before.id }, prisma)).toBeNull();
      const running = await setCampaign("playing");
      expect(await settingsEditBlocker({ campaignId: running.id }, prisma)).toMatch(/уже началось/);
    });

    it("campaign dates must be in order", async () => {
      const e = await setCampaign("before");
      const dates = {
        play_starts_at: e.play_starts_at, play_ends_at: e.play_ends_at, lock_at: e.lock_at,
        choice_deadline_at: e.choice_deadline_at, repick_deadline_at: e.repick_deadline_at, sale_ends_at: e.sale_ends_at,
      };
      expect(await settingsEditBlocker({ campaignId: e.id, settings: dates }, prisma)).toBeNull();
      const swapped = { ...dates, sale_ends_at: new Date(e.lock_at.getTime() - 1000) };
      expect(await settingsEditBlocker({ campaignId: e.id, settings: swapped }, prisma)).toMatch(/sale_ends_at/);
      for (const bad of [0, -1, 1.5, "abc"]) {
        expect(await settingsEditBlocker({ campaignId: e.id, settings: { ...dates, plays_per_day: bad } }, prisma)).toMatch(/Вращений в день/);
      }
      expect(await settingsEditBlocker({ campaignId: e.id, settings: { ...dates, accounts_per_steam: "3" } }, prisma)).toBeNull();
    });

    it("a settings edit writes before/after to the audit log", async () => {
      const outcome = campaign.outcomes[0];
      await auditSettingsEdit({
        campaignId: campaign.id, admin: ADMIN, resource: "CampaignOutcome", targetId: outcome.id,
        before: { weight: 291 }, after: { weight: 290 },
      }, prisma);
      expect(await auditFor(outcome.id)).toMatchObject([
        { action: "CampaignOutcome.update", actor: ADMIN, details: { before: { weight: 291 }, after: { weight: 290 } } },
      ]);
    });
  });

  /* ─────────────────────────────── flags & overview ─────────────────────────────── */

  it("resolving a flag closes it once", async () => {
    const flag = await prisma.campaignFlag.create({ data: { campaign_id: campaign.id, kind: "ip", key: "1.2.3.4", user_ids: ["a", "b"] } });
    expect((await resolveFlag({ flagId: flag.id, admin: ADMIN }, prisma)).ok).toBe(true);
    expect((await resolveFlag({ flagId: flag.id, admin: ADMIN }, prisma)).ok).toBe(false);
  });

  it("the overview counts players, tiers, expected cost and claims", async () => {
    await lockedClaim({ tierIndex: 2 });
    await lockedClaim({ tierIndex: 0 });
    const o = await campaignOverview(prisma);
    expect(o).toMatchObject({ players: 2, weightsTotal: 1000, claims: { locked: 2 }, expectedCostEur: 105 });
    expect(o.perTier.map((t) => t.users)).toEqual([1, 0, 1]);
    expect(o.attention).toMatchObject({ toGift: 2, priceUnchecked: 2, overCap: 0, noGame: 0, profileChecks: 1 });
    expect(o.top5).toHaveLength(2);
  });

  it("claim list columns show the player's username, points, prize, game and price", async () => {
    const claim = await lockedClaim({ banned: true });
    await prisma.campaignClaim.update({ where: { id: claim.id }, data: { steam_app_name: "Hades", price_cents: 899 } });
    const user = await prisma.user.findUnique({ where: { id: claim.user_id } });
    const [r] = await decorateClaims([{ params: { id: claim.id } }], prisma);
    expect(r.params).toMatchObject({
      owner: `${user.username} (Заблокирован)`,
      points: 300,
      prize: "до 5 €",
      game: "Hades",
      price: "8,99 € — выше лимита!",
    });
  });
});
