import { Router } from "express";
import { prisma } from "../db.js";
import { requireAuth } from "../auth.js";
import { broadcast } from "../sse.js";
import { asyncHandler } from "../helpers/common.js";
import { sendCampaignAdminAlert, sendCampaignUserEmail } from "../email.js";
import { campaignClaimSchema } from "../helpers/validation.js";
import {
  getActiveCampaign,
  getCampaignBySlug,
  campaignPhase,
  moscowDay,
  dayToDate,
  nextMoscowMidnight,
  pickOutcome,
  chancePercent,
  currentTier,
  nextTier,
  pointsFor,
  rankParticipants,
  getLeaderboard,
  SUPPORTED_MECHANICS,
} from "../helpers/campaigns.js";
import { checkEligibility } from "../helpers/campaign-eligibility.js";
import { resolveSteamKey } from "../helpers/steam-key.js";
import { storeClaimApp } from "../helpers/steam-price.js";
import { withCampaignLocks, playerLock, steamLock } from "../helpers/campaign-locks.js";
import { canEditGame, capCentsFor, transition } from "../helpers/campaign-claims.js";

/*
 * Campaign API. Shared campaign data (setup, tiers, odds for drawing, leaderboard) is separate
 * from the personal state a user needs to render their page. Everything requires a session:
 * campaigns are hidden from guests.
 */
const router = Router();

// Local testing switch (CAMPAIGN_DEV_UNLIMITED_PLAYS=1), ignored in production: skips the daily play limit.
const UNLIMITED_PLAYS = process.env.CAMPAIGN_DEV_UNLIMITED_PLAYS === "1" && process.env.NODE_ENV !== "production";

const INELIGIBLE_TEXT = {
  banned: "Заблокированные аккаунты не участвуют в «Зимнем колесе»",
  registered_after_cutoff: "Участвуют аккаунты, зарегистрированные до 1 декабря 2026 года",
  no_shout_before_cutoff: "Участвуют аккаунты, у которых есть хотя бы один вопль до 1 декабря 2026 года",
  no_steam_link: "Добавьте ссылку на профиль Steam в свой профиль",
  steam_account_taken: "Этот аккаунт Steam уже участвует в «Зимнем колесе»",
};

const eur = (cents) => (cents == null ? null : cents / 100);
const iso = (date) => (date ? date.toISOString() : null);

/** A player's current claim: the most recent one (an event may allow more than one). */
function latestClaim(db, campaignId, userId) {
  return db.campaignClaim.findFirst({ where: { campaign_id: campaignId, user_id: userId }, orderBy: { created_at: "desc" } });
}

function ineligible(res, reason) {
  return res.status(403).json({ error: INELIGIBLE_TEXT[reason], code: "not_eligible", reason });
}

/** Loads the campaign named in the path, or answers 404. */
async function loadCampaign(req, res) {
  const campaign = await getCampaignBySlug(prisma, req.params.slug);
  if (!campaign) res.status(404).json({ error: "Кампания не найдена", code: "not_found" });
  return campaign;
}

/**
 * The same for every user. Outcome odds are included because the wheel draws each slice at its
 * real size; hiding them would mean drawing equal slices that misstate the chances. Fairness never
 * depends on secrecy: the server picks every result.
 */
function campaignDTO(campaign, now) {
  return {
    slug: campaign.slug,
    mechanic: campaign.mechanic,
    phase: campaignPhase(campaign, now),
    playStartsAt: iso(campaign.play_starts_at),
    playEndsAt: iso(campaign.play_ends_at),
    lockAt: iso(campaign.lock_at),
    choiceDeadlineAt: iso(campaign.choice_deadline_at),
    repickDeadlineAt: iso(campaign.repick_deadline_at),
    saleEndsAt: iso(campaign.sale_ends_at),
    giftingSteamUrl: campaign.gifting_steam_url,
    outcomes: campaign.outcomes.map((o) => ({
      position: o.position,
      label: o.label,
      points: o.points,
      chancePercent: chancePercent(o, campaign.outcomes),
      isJackpot: o.is_jackpot,
    })),
    tiers: campaign.tiers.map((t) => ({ threshold: t.threshold, capEur: eur(t.cap_cents), label: t.label })),
    grandPrizeCapEur: eur(campaign.grand_prize_cap_cents),
  };
}

/** Before the lock a claim's tier follows current points; the lock step fixes `tier_id`. */
function claimDTO(claim, campaign, points, now) {
  if (!claim) return null;
  const tier = claim.tier_id
    ? campaign.tiers.find((t) => t.id === claim.tier_id)
    : currentTier(points, campaign.tiers);
  return {
    status: claim.status,
    isGrandPrize: claim.is_grand_prize,
    tierCapEur: eur(capCentsFor(claim, tier, campaign)),
    steamAppUrl: claim.steam_app_url,
    reason: claim.reason,
    canEditGame: canEditGame(claim, campaign, now),
  };
}

function nextPlayAt(campaign, now, playedToday) {
  if (!playedToday) return null;
  const next = nextMoscowMidnight(now);
  return next < campaign.play_ends_at ? iso(next) : null;
}

/* ─────────────────────────── shared campaign data ─────────────────────────── */

router.get("/campaigns/current", requireAuth, asyncHandler(async (req, res) => {
  const now = new Date();
  const campaign = await getActiveCampaign(prisma, now);
  res.json({ campaign: campaign ? campaignDTO(campaign, now) : null });
}));

router.get("/campaigns/:slug", requireAuth, asyncHandler(async (req, res) => {
  const campaign = await loadCampaign(req, res);
  if (campaign) res.json({ campaign: campaignDTO(campaign, new Date()) });
}));

router.get("/campaigns/:slug/leaderboard", requireAuth, asyncHandler(async (req, res) => {
  const campaign = await loadCampaign(req, res);
  if (campaign) res.json({ leaderboard: await getLeaderboard(prisma, campaign.id) });
}));

/* ───────────────────────────── personal state ───────────────────────────── */

router.get("/campaigns/:slug/me", requireAuth, asyncHandler(async (req, res) => {
  const now = new Date();
  const userId = req.session.user.id;
  const campaign = await loadCampaign(req, res);
  if (!campaign) return;

  const [eligibility, points, playsToday, claim, pendingSteamChange] = await Promise.all([
    checkEligibility(prisma, userId, campaign),
    pointsFor(prisma, campaign.id, userId),
    prisma.campaignPlay.count({ where: { campaign_id: campaign.id, user_id: userId, day: dayToDate(moscowDay(now)) } }),
    latestClaim(prisma, campaign.id, userId),
    prisma.steamLinkChangeRequest.count({ where: { campaign_id: campaign.id, user_id: userId, status: "pending" } }),
  ]);

  const playedToday = !UNLIMITED_PLAYS && playsToday >= campaign.plays_per_day;
  const reached = currentTier(points, campaign.tiers);
  const upcoming = nextTier(points, campaign.tiers);
  const rank = points > 0
    ? (await rankParticipants(prisma, campaign.id)).findIndex((r) => r.userId === userId) + 1 || null
    : null;

  res.json({
    eligibility: eligibility.eligible ? { eligible: true } : { eligible: false, reason: eligibility.reason },
    points,
    playedToday,
    nextPlayAt: nextPlayAt(campaign, now, playedToday),
    currentTier: reached ? { threshold: reached.threshold, capEur: eur(reached.cap_cents) } : null,
    nextTier: upcoming ? { threshold: upcoming.threshold, pointsAway: upcoming.threshold - points } : null,
    rank,
    steamUrl: eligibility.participant?.steam_url ?? eligibility.steamUrl ?? null,
    pendingSteamChange: pendingSteamChange > 0,
    claim: claimDTO(claim, campaign, points, now),
  });
}));

/* ───────────────────────────────── play ───────────────────────────────── */

async function announceJackpot(userId, outcome, playId) {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true } });
  broadcast("campaign_jackpot", { username: user.username, points: outcome.points, label: outcome.label });
  sendCampaignAdminAlert(`${outcome.label} +${outcome.points}: ${user.username}`, [
    `${user.username} выиграл ${outcome.label.toLowerCase()} (+${outcome.points}).`,
  ], `/admin/resources/CampaignPlay/records/${playId}/show`);
}

router.post("/campaigns/:slug/play", requireAuth, asyncHandler(async (req, res) => {
  const now = new Date();
  const userId = req.session.user.id;
  const campaign = await loadCampaign(req, res);
  if (!campaign) return;
  if (!SUPPORTED_MECHANICS.includes(campaign.mechanic) || campaignPhase(campaign, now) !== "playing") {
    return res.status(423).json({ error: "Колесо сейчас не крутится", code: "window_closed" });
  }

  const eligibility = await checkEligibility(prisma, userId, campaign);
  if (!eligibility.eligible) return ineligible(res, eligibility.reason);

  // Resolved outside the transaction: it may hit Steam over the network.
  const steamKey = eligibility.participant ? null : await resolveSteamKey(eligibility.steamUrl);
  if (!eligibility.participant && !steamKey) return ineligible(res, "no_steam_link");

  const outcome = pickOutcome(campaign.outcomes);
  if (outcome.kind !== "points") throw new Error(`Unsupported outcome kind "${outcome.kind}"`);
  const day = dayToDate(moscowDay(now));

  // Limits are counted and the play written under the player's lock (and, for a first play, the
  // Steam account's), so parallel plays cannot both slip under a limit. Committed before any reply.
  const locks = [playerLock(campaign.id, userId), ...(steamKey ? [steamLock(campaign.id, steamKey)] : [])];
  const result = await withCampaignLocks(prisma, locks, async (tx) => {
    const playsToday = await tx.campaignPlay.count({ where: { campaign_id: campaign.id, user_id: userId, day } });
    if (!UNLIMITED_PLAYS && playsToday >= campaign.plays_per_day) return { refused: "already_played" };

    const participant = await tx.campaignParticipant.findUnique({
      where: { campaign_id_user_id: { campaign_id: campaign.id, user_id: userId } },
    });
    if (!participant) {
      const sharing = await tx.campaignParticipant.count({ where: { campaign_id: campaign.id, steam_key: steamKey } });
      if (sharing >= campaign.accounts_per_steam) return { refused: "steam_account_taken" };
      await tx.campaignParticipant.create({
        data: { campaign_id: campaign.id, user_id: userId, steam_url: eligibility.steamUrl, steam_key: steamKey },
      });
    }

    const before = await pointsFor(tx, campaign.id, userId);
    const play = await tx.campaignPlay.create({
      data: { campaign_id: campaign.id, user_id: userId, day, outcome_id: outcome.id, points: outcome.points },
    });
    return { play, before, playsLeft: campaign.plays_per_day - playsToday - 1 };
  });

  if (result.refused === "already_played") {
    const next = nextPlayAt(campaign, now, true);
    const spent = campaign.plays_per_day === 1 ? "Сегодня вы уже крутили колесо" : "Вращения на сегодня закончились";
    return res.status(409).json({
      error: next ? `${spent}. Следующее вращение — завтра в 00:00 МСК` : `${spent}. Это был последний день вращений`,
      code: "already_played",
      nextPlayAt: next,
    });
  }
  if (result.refused === "steam_account_taken") {
    return res.status(403).json({ error: INELIGIBLE_TEXT.steam_account_taken, code: "steam_account_taken" });
  }
  const { play, before, playsLeft } = result;

  const total = before + outcome.points;
  const was = currentTier(before, campaign.tiers);
  const reached = currentTier(total, campaign.tiers);

  if (outcome.is_jackpot) {
    announceJackpot(userId, outcome, play.id).catch((err) => console.error("[Campaigns] Jackpot announce failed:", err));
  }

  res.json({
    outcomePosition: outcome.position,
    points: outcome.points,
    label: outcome.label,
    isJackpot: outcome.is_jackpot,
    total,
    unlockedTier: reached && reached !== was ? { threshold: reached.threshold, capEur: eur(reached.cap_cents) } : null,
    nextPlayAt: UNLIMITED_PLAYS ? null : nextPlayAt(campaign, now, playsLeft <= 0),
  });
}));

/* ───────────────────────────────── claim ───────────────────────────────── */

function isRepickWindow(campaign, now) {
  return now >= campaign.lock_at && now < campaign.sale_ends_at;
}

router.put("/campaigns/:slug/claim", requireAuth, asyncHandler(async (req, res) => {
  const now = new Date();
  const userId = req.session.user.id;

  const parsed = campaignClaimSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: "Нужна ссылка на страницу игры в магазине Steam", code: "invalid_store_url" });
  }
  const { steamAppId, steamAppUrl } = parsed.data.steamAppUrl;

  const campaign = await loadCampaign(req, res);
  if (!campaign) return;

  const eligibility = await checkEligibility(prisma, userId, campaign);
  if (!eligibility.eligible) return ineligible(res, eligibility.reason);

  const points = await pointsFor(prisma, campaign.id, userId);
  // A new game invalidates what the admin panel knows about the old one; storeClaimApp refills it below.
  const gameData = (changed) => ({
    steam_app_id: steamAppId,
    steam_app_url: steamAppUrl,
    ...(changed ? { steam_app_name: null, price_cents: null, price_currency: null, price_checked_at: null } : {}),
  });

  // The latest claim is edited while it is editable; otherwise a new one opens if the event's
  // claims_per_user allows it. Under the player's lock, so parallel saves (double click) cannot open two.
  const result = await withCampaignLocks(prisma, [playerLock(campaign.id, userId)], async (tx) => {
    const latest = await latestClaim(tx, campaign.id, userId);
    if (latest && canEditGame(latest, campaign, now)) {
      const gameChanged = latest.steam_app_id !== steamAppId;
      if (latest.status === "sent_back") {
        const claim = await transition(tx, latest, "repick", { ...gameData(gameChanged), reason: null });
        return { claim, gameChanged, wasSentBack: true };
      }
      await tx.campaignClaim.updateMany({ where: { id: latest.id, status: latest.status }, data: gameData(gameChanged) });
      return { claim: await tx.campaignClaim.findUnique({ where: { id: latest.id } }), gameChanged, wasSentBack: false };
    }

    if (!currentTier(points, campaign.tiers)) return { refused: "no_tier" };
    const claims = latest ? await tx.campaignClaim.count({ where: { campaign_id: campaign.id, user_id: userId } }) : 0;
    if (claims >= campaign.claims_per_user || !canEditGame(null, campaign, now)) return { refused: "deadline_passed" };
    const claim = await tx.campaignClaim.create({
      data: { campaign_id: campaign.id, user_id: userId, status: "open", ...gameData(true) },
    });
    return { claim, gameChanged: true, wasSentBack: false };
  });

  if (result.refused === "no_tier") {
    return res.status(409).json({ error: "Подарок открывается с 300 очков", code: "no_tier" });
  }
  if (result.refused === "deadline_passed") {
    return res.status(423).json({ error: "Срок выбора игры прошёл", code: "deadline_passed" });
  }
  const { claim, gameChanged, wasSentBack } = result;

  if (gameChanged) {
    // In the background: the player's save must not wait on (or fail with) the Steam store.
    storeClaimApp(prisma, claim.id, steamAppId).catch((err) => console.error("[Campaigns] Steam app lookup failed:", err));
  }

  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true, email: true } });
  sendCampaignUserEmail(user.email, "claim_saved", [
    "Вы выбрали игру для подарка в «Зимнем колесе» на Воплях:",
    steamAppUrl,
    "Если это были не вы, смените пароль и напишите администрации.",
  ]);
  if (wasSentBack && isRepickWindow(campaign, now)) {
    sendCampaignAdminAlert(`Новая игра после возврата: ${user.username}`, [
      `${user.username} выбрал другую игру: ${steamAppUrl}`,
    ], `/admin/resources/CampaignClaim/records/${claim.id}/show`);
  }

  res.json({ claim: claimDTO(claim, campaign, points, now) });
}));

export default router;
