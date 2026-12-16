/** Fixtures for the event job tests (real database, see tests/setup-db.ts). */
import { randomUUID } from "crypto";
import { prisma } from "../src/db.js";
import { SYSTEM_USER_ID } from "../src/helpers/system-user.js";

export { prisma };

const HOUR = 3_600_000;

export async function cleanEvents() {
  await prisma.notification.deleteMany();
  await prisma.eventAward.deleteMany();
  await prisma.eventPointsSpin.deleteMany();
  await prisma.eventPointsScore.deleteMany();
  await prisma.eventParticipant.deleteMany();
  await prisma.event.deleteMany();
  await prisma.shout.deleteMany();
  await prisma.user.deleteMany({ where: { id: { not: SYSTEM_USER_ID } } });
}

export async function user(over: { email?: string | null; is_banned?: number; created_at?: Date } = {}) {
  const id = randomUUID();
  return prisma.user.create({
    data: {
      id,
      username: `u_${id.slice(0, 8)}`,
      password_hash: "x",
      avatar: "a",
      email: over.email === undefined ? `${id.slice(0, 8)}@test.local` : over.email,
      is_banned: over.is_banned ?? 0,
      created_at: over.created_at ?? new Date(Date.now() - 100 * 24 * HOUR),
    },
  });
}

export const DEFAULT_REWARDS = [{ min_points: 300, title: "Порог 300", cap_minor: 500 }];

/** An event whose active phase ended a minute ago; claiming still ahead. */
export async function endedEvent(over: Record<string, unknown> & { rewards?: unknown[] } = {}) {
  const t = Date.now();
  const id = randomUUID();
  const { rewards, ...rest } = over;
  return prisma.event.create({
    data: {
      id,
      slug: `ev-${id.slice(0, 8)}`,
      title: "Тест",
      mechanic: "points",
      starts_at: new Date(t - 10 * HOUR),
      ends_at: new Date(t - 60_000),
      claim_ends_at: new Date(t + HOUR),
      game_config: {
        allowance: { per_period: 1, period: "calendar_day" },
        source: { type: "weighted_draw", outcomes: [] },
        rewards: rewards ?? DEFAULT_REWARDS,
        top_list_size: 10,
      },
      eligibility: {},
      ...rest,
    },
  });
}

let steamSeq = 0;

/** A unique steamID64 per call, so participants never collide on (event_id, steam_id). */
export const nextSteamId = () => String(76561198000000000n + BigInt(++steamSeq) + BigInt(Date.now() % 1_000_000) * 1000n);

/** A participant with its score row, as the points mechanic's onJoin creates it. */
export async function participant(eventId: string, userId: string, over: { points?: number; reachedAt?: Date; joinedAt?: Date } = {}) {
  const created = await prisma.eventParticipant.create({
    data: { event_id: eventId, user_id: userId, steam_id: nextSteamId(), joined_at: over.joinedAt ?? new Date() },
  });
  await prisma.eventPointsScore.create({
    data: {
      event_id: eventId,
      user_id: userId,
      points: over.points ?? 0,
      reached_points_at: over.reachedAt ?? (over.points ? new Date() : null),
    },
  });
  return created;
}
