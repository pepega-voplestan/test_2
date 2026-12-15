/**
 * Test fixture factories — create records directly via Prisma.
 * All functions return the created record. Users also include `_rawPassword`.
 */
import crypto from "crypto";
import bcrypt from "bcryptjs";
import { getTestPrisma } from "../helpers.js";

const uuid = () => crypto.randomUUID();
const now = () => new Date().toISOString();

const DEFAULT_PASSWORD = "testpass123";

/**
 * Create a user with a hashed password.
 * @returns {Promise<object>} User record + `_rawPassword`
 */
export async function createUser(overrides = {}) {
  const prisma = getTestPrisma();
  const id = overrides.id || uuid();
  const username = overrides.username || `user_${id.slice(0, 8)}`;
  const rawPassword = overrides.password || DEFAULT_PASSWORD;
  const passwordHash = await bcrypt.hash(rawPassword, 4); // low rounds for speed

  const user = await prisma.user.create({
    data: {
      id,
      username,
      password_hash: passwordHash,
      avatar: overrides.avatar || `https://api.dicebear.com/7.x/thumbs/svg?seed=${encodeURIComponent(username)}`,
      email: overrides.email || `${username}@test.local`,
      is_banned: overrides.is_banned ?? 0,
      is_media_allowed: overrides.is_media_allowed ?? true,
      created_at: overrides.created_at || now(),
    },
  });

  return { ...user, _rawPassword: rawPassword };
}

/**
 * Create a shout.
 */
export async function createShout(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.userId) throw new Error("createShout requires userId");

  return prisma.shout.create({
    data: {
      id: overrides.id || uuid(),
      user_id: overrides.userId,
      content: overrides.content || "Test shout content",
      is_deleted: overrides.is_deleted ?? 0,
      created_at: overrides.created_at || now(),
    },
  });
}

/**
 * Create a comment on a shout.
 */
export async function createComment(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.shoutId) throw new Error("createComment requires shoutId");
  if (!overrides.userId) throw new Error("createComment requires userId");

  return prisma.comment.create({
    data: {
      id: overrides.id || uuid(),
      shout_id: overrides.shoutId,
      user_id: overrides.userId,
      content: overrides.content || "Test comment content",
      is_deleted: overrides.is_deleted ?? 0,
      created_at: overrides.created_at || now(),
    },
  });
}

/**
 * Create a media record.
 */
export async function createMedia(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.userId) throw new Error("createMedia requires userId");

  return prisma.media.create({
    data: {
      id: overrides.id || uuid(),
      user_id: overrides.userId,
      media_type: overrides.mediaType || "image",
      media_url: overrides.mediaUrl || "uploads/test/image.webp",
      media_meta: overrides.mediaMeta || JSON.stringify({ w: 320, h: 240, size: 1024, mime: "image/webp", animated: false }),
      created_at: overrides.created_at || now(),
    },
  });
}

/**
 * Create an announcement.
 */
export async function createAnnouncement(overrides = {}) {
  const prisma = getTestPrisma();

  return prisma.announcement.create({
    data: {
      id: overrides.id || uuid(),
      title: overrides.title || "Test Title",
      content: overrides.content || "Test announcement",
      is_deleted: overrides.is_deleted ?? 0,
      created_at: overrides.created_at || now(),
    },
  });
}

/**
 * Create a notification.
 */
export async function createNotification(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.userId) throw new Error("createNotification requires userId");
  if (!overrides.actorId) throw new Error("createNotification requires actorId");

  return prisma.notification.create({
    data: {
      id: overrides.id || uuid(),
      user_id: overrides.userId,
      actor_id: overrides.actorId,
      type: overrides.type || "mention",
      shout_id: overrides.shoutId || null,
      comment_id: overrides.commentId || null,
      is_read: overrides.is_read ?? 0,
      payload: overrides.payload ?? undefined,
      created_at: overrides.created_at || now(),
    },
  });
}

/**
 * Create a shout like.
 */
export async function createShoutLike(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.shoutId) throw new Error("createShoutLike requires shoutId");
  if (!overrides.userId) throw new Error("createShoutLike requires userId");

  return prisma.shoutLike.create({
    data: {
      shout_id: overrides.shoutId,
      user_id: overrides.userId,
    },
  });
}

/**
 * Create a comment like.
 */
export async function createCommentLike(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.commentId) throw new Error("createCommentLike requires commentId");
  if (!overrides.userId) throw new Error("createCommentLike requires userId");

  return prisma.commentLike.create({
    data: {
      comment_id: overrides.commentId,
      user_id: overrides.userId,
    },
  });
}

/**
 * Create an ignored user relationship.
 */
export async function createIgnoredUser(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.ownerUserId) throw new Error("createIgnoredUser requires ownerUserId");
  if (!overrides.targetUserId) throw new Error("createIgnoredUser requires targetUserId");

  return prisma.ignoredUser.create({
    data: {
      id: overrides.id || uuid(),
      owner_user_id: overrides.ownerUserId,
      target_user_id: overrides.targetUserId,
      created_at: overrides.created_at || now(),
      updated_at: overrides.updated_at || now(),
    },
  });
}

/**
 * Create a poll attached to a shout.
 */
export async function createPoll(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.shoutId) throw new Error("createPoll requires shoutId");

  const options = overrides.options || ["Option A", "Option B"];

  return prisma.poll.create({
    data: {
      id: overrides.id || uuid(),
      shout_id: overrides.shoutId,
      multi: overrides.multi ?? 0,
      options: {
        create: options.map(text => ({
          id: uuid(),
          text,
          votes: 0,
        })),
      },
    },
    include: { options: true },
  });
}

/**
 * Create a poll vote.
 */
export async function createPollVote(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.optionId) throw new Error("createPollVote requires optionId");
  if (!overrides.userId) throw new Error("createPollVote requires userId");

  const vote = await prisma.pollVote.create({
    data: {
      id: overrides.id || uuid(),
      option_id: overrides.optionId,
      user_id: overrides.userId,
    },
  });

  // Increment the option vote count
  await prisma.pollOption.update({
    where: { id: overrides.optionId },
    data: { votes: { increment: 1 } },
  });

  return vote;
}

/**
 * Create a social link for a user.
 */
export async function createSocial(overrides = {}) {
  const prisma = getTestPrisma();
  if (!overrides.userId) throw new Error("createSocial requires userId");

  return prisma.social.create({
    data: {
      id: overrides.id || uuid(),
      user_id: overrides.userId,
      type: overrides.type || "steam",
      url: overrides.url || "https://steamcommunity.com/id/testuser",
      display_name: overrides.display_name || "testuser",
      created_at: overrides.created_at || now(),
      updated_at: overrides.updated_at || now(),
    },
  });
}

/**
 * Create a verification code.
 */
export async function createVerificationCode(overrides = {}) {
  const prisma = getTestPrisma();

  return prisma.verificationCode.create({
    data: {
      id: overrides.id || uuid(),
      email: overrides.email || "test@test.local",
      code: overrides.code || "123456",
      purpose: overrides.purpose || "register",
      payload: overrides.payload || null,
      expires_at: overrides.expires_at || new Date(Date.now() + 10 * 60 * 1000).toISOString(),
      used: overrides.used ?? 0,
      attempts: overrides.attempts ?? 0,
      created_at: overrides.created_at || now(),
    },
  });
}

/* ───────────── Events platform (feature 014) ───────────── */

const HOUR = 60 * 60 * 1000;

export const DEFAULT_EVENT_CONFIG = {
  allowance: { per_period: 1, period: "calendar_day" },
  source: {
    type: "weighted_draw",
    outcomes: [
      { label: "+10", points: 10, weight: 1, jackpot: false },
      { label: "+20", points: 20, weight: 1, jackpot: false },
    ],
  },
};

/** An event that is active now: started 1 h ago, ends in 1 h, claiming 1 h after that. */
export async function createEvent(overrides = {}) {
  const prisma = getTestPrisma();
  const t = Date.now();
  const id = overrides.id || uuid();
  const { prizes, ...rest } = overrides;
  const event = await prisma.event.create({
    data: {
      id,
      slug: `ev-${id.slice(0, 8)}`,
      title: "Тестовое событие",
      mechanic: "points",
      starts_at: new Date(t - HOUR),
      ends_at: new Date(t + HOUR),
      claim_ends_at: new Date(t + 2 * HOUR),
      game_config: DEFAULT_EVENT_CONFIG,
      eligibility: {},
      gifting_profile_url: "https://steamcommunity.com/id/vopley",
      top_list_size: 10,
      ...rest,
    },
  });
  for (const prize of prizes ?? []) await createPrize(id, prize);
  return event;
}

export async function createPrize(eventId, overrides = {}) {
  const prisma = getTestPrisma();
  const quantity = overrides.quantity ?? null;
  return prisma.eventPrize.create({
    data: {
      id: overrides.id || uuid(),
      event_id: eventId,
      kind: "steam_gift",
      title: overrides.title || "Игра до 5 €",
      quantity,
      remaining: overrides.remaining ?? quantity,
      price_cap_minor: overrides.price_cap_minor ?? 500,
      currency: "EUR",
      award_rule: overrides.award_rule || { type: "milestone", threshold: 300 },
      meta: overrides.meta || { store_country: "nl" },
      retired_at: overrides.retired_at ?? null,
    },
  });
}

let steamSeq = 0;

/** A fresh, valid steamID64 (7656119 + 10 digits), unique within a test run. */
export function nextSteamId() {
  steamSeq += 1;
  return `7656119${String(8_000_000_000 + steamSeq).padStart(10, "0")}`;
}

export const steamProfileUrl = (steamId) => `https://steamcommunity.com/profiles/${steamId}`;

export async function createParticipant(eventId, userId, overrides = {}) {
  const prisma = getTestPrisma();
  const steamId = overrides.steamId ?? nextSteamId();
  return prisma.eventParticipant.create({
    data: {
      id: overrides.id || uuid(),
      event_id: eventId,
      user_id: userId,
      steam_id: steamId,
      points: overrides.points ?? 0,
      reached_points_at: overrides.reached_points_at ?? (overrides.points ? new Date() : null),
      kind_data: { steam: { url: steamProfileUrl(steamId) } },
      joined_at: overrides.joined_at || new Date(),
    },
  });
}

export async function createAward(overrides = {}) {
  const prisma = getTestPrisma();
  return prisma.eventAward.create({
    data: {
      id: overrides.id || uuid(),
      event_id: overrides.eventId,
      user_id: overrides.userId,
      prize_id: overrides.prizeId,
      status: overrides.status || "pending_choice",
      choice: overrides.choice ?? undefined,
      target: overrides.target || {},
      reason: overrides.reason ?? null,
      forfeit_reason: overrides.forfeit_reason ?? null,
      delivered_at: overrides.delivered_at ?? null,
    },
  });
}

/**
 * Point the mocked `lookupPrice` at fixed answers. The calling test file must mock the module:
 *   vi.mock("../../src/helpers/steam.js", async (orig) => ({ ...(await orig()), lookupPrice: vi.fn() }));
 * @param {Record<number, { priceMinor: number, currency?: string, name?: string } | "fail">} prices
 */
export async function stubSteamPrice(prices) {
  const steam = await import("../../src/helpers/steam.js");
  steam.lookupPrice.mockImplementation(async (appId) => {
    const answer = prices[appId];
    if (!answer || answer === "fail") return { ok: false, reason: "network" };
    return { ok: true, priceMinor: answer.priceMinor, currency: answer.currency || "EUR", name: answer.name || `Игра ${appId}` };
  });
}
