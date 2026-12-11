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

/* ───────────────────────── Winter Sale Wheel ───────────────────────── */

const HOUR = 3600_000;
const DAY = 24 * HOUR;
export const CAMPAIGN_SLUG = "winter-2026";
export const DEFAULT_OUTCOME_WEIGHTS = [291, 250, 180, 120, 80, 50, 20, 7, 2];

/** Spin start for each phase, relative to now; the other dates follow the real calendar's spacing. */
const PHASE_START = {
  before: () => Date.now() + DAY,
  playing: () => Date.now() - 3 * DAY,
  locked: () => Date.now() - 17 * DAY - HOUR,
  closed: () => Date.now() - 17 * DAY - 45 * HOUR - DAY,
};

/**
 * Shift the migration-seeded campaign (never a second one) into `phase` relative to now, clear
 * lock/close markers and restore the agreed weights. `overrides` sets any date explicitly.
 */
export async function setCampaign(phase = "playing", overrides = {}) {
  const prisma = getTestPrisma();
  const start = PHASE_START[phase]();
  const lock = start + 17 * DAY;
  const campaign = await prisma.campaign.update({
    where: { slug: CAMPAIGN_SLUG },
    data: {
      play_starts_at: new Date(start),
      play_ends_at: new Date(lock),
      lock_at: new Date(lock),
      choice_deadline_at: new Date(lock + 12 * HOUR),
      repick_deadline_at: new Date(lock + 42 * HOUR),
      sale_ends_at: new Date(lock + 45 * HOUR),
      // Fixed well in the past so a phase shift never moves fixture users across the cutoff.
      account_cutoff_at: new Date(Date.now() - 60 * DAY),
      locked_at: null,
      closed_at: null,
      gifting_steam_url: "https://steamcommunity.com/id/vopley_gifts",
      plays_per_day: 1,
      claims_per_user: 1,
      accounts_per_steam: 1,
      ...overrides,
    },
  });
  const outcomes = await prisma.campaignOutcome.findMany({ where: { campaign_id: campaign.id }, orderBy: { position: "asc" } });
  for (const s of outcomes) {
    await prisma.campaignOutcome.update({ where: { id: s.id }, data: { weight: DEFAULT_OUTCOME_WEIGHTS[s.position] } });
  }
  return prisma.campaign.findUnique({
    where: { id: campaign.id },
    include: { outcomes: { orderBy: { position: "asc" } }, tiers: { orderBy: { threshold: "asc" } } },
  });
}

/** Force every spin onto one outcome (e.g. the jackpot) by zeroing the other weights. */
export async function forceCampaignOutcome(campaign, position) {
  const prisma = getTestPrisma();
  for (const s of campaign.outcomes) {
    await prisma.campaignOutcome.update({ where: { id: s.id }, data: { weight: s.position === position ? 1000 : 0 } });
  }
}

/**
 * A user who meets every eligibility rule for `campaign` unless told otherwise: registered and
 * posting before the cutoff, with a Steam link.
 */
export async function createCampaignUser(campaign, opts = {}) {
  const beforeCutoff = new Date(campaign.account_cutoff_at.getTime() - DAY);
  const user = await createUser({
    created_at: opts.registeredAt ?? beforeCutoff,
    is_banned: opts.banned ? 1 : 0,
    ...(opts.email !== undefined ? { email: opts.email } : {}),
  });
  if (opts.withShout !== false) {
    await createShout({ userId: user.id, created_at: beforeCutoff, is_deleted: opts.shoutDeleted ? 1 : 0 });
  }
  if (opts.steamUrl !== null) {
    await createSocial({
      userId: user.id,
      type: "steam",
      url: opts.steamUrl ?? `https://steamcommunity.com/profiles/7656119${String(Math.floor(Math.random() * 1e10)).padStart(10, "0")}`,
    });
  }
  return user;
}

/** Record spins directly (bypassing the API) on consecutive past Moscow days. */
export async function createCampaignPlays(campaign, userId, pointsList, { participantSteamUrl } = {}) {
  const prisma = getTestPrisma();
  const outcome = campaign.outcomes[0];
  const startDay = new Date(campaign.play_starts_at.getTime() + 3 * HOUR);
  if (participantSteamUrl !== null) {
    const steamUrl = participantSteamUrl ?? `https://steamcommunity.com/profiles/${userId}`;
    await prisma.campaignParticipant.upsert({
      where: { campaign_id_user_id: { campaign_id: campaign.id, user_id: userId } },
      create: { campaign_id: campaign.id, user_id: userId, steam_url: steamUrl, steam_key: `key-${userId}` },
      update: {},
    });
  }
  const offset = await prisma.campaignPlay.count({ where: { campaign_id: campaign.id, user_id: userId } });
  const spins = [];
  for (let i = 0; i < pointsList.length; i++) {
    const at = new Date(startDay.getTime() + (offset + i) * DAY);
    spins.push(
      await prisma.campaignPlay.create({
        data: {
          campaign_id: campaign.id,
          user_id: userId,
          day: new Date(`${at.toISOString().slice(0, 10)}T00:00:00.000Z`),
          outcome_id: outcome.id,
          points: pointsList[i],
          created_at: at,
        },
      })
    );
  }
  return spins;
}
