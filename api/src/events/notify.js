/**
 * Event notifications (FR-050). Rows are written inside the caller's transaction; the SSE
 * push happens only after commit (`flush`), so a rolled-back change never notifies anyone.
 * A notification points at its award through `payload.event_award_id`, with no FK: the
 * notification outlives nothing it depends on, and a missing award just drops the event part.
 */
import { broadcastToUser } from "../sse.js";
import { SYSTEM_USER_ID } from "../helpers/system-user.js";
import { utcTimestamp, avatarFor } from "../helpers/common.js";
import { notificationPayloadSchemas } from "../helpers/validation.js";
import { getPhase } from "./gate.js";
import { canChoose } from "./award-transitions.js";

export const EVENT_NOTIFICATION_TYPES = ["event_award_pending", "event_award_rejected", "event_award_delivered", "event_award_forfeited"];

export const eventPath = (event) => `/${event.slug}`;

/**
 * The `event` part of the notification DTO, shared with GET /notifications. `payload` is
 * the notification's own; its reason wins over the award's, which a re-pick clears.
 */
export function eventNotificationPart(award, now = new Date(), payload = null) {
  return {
    title: award.event.title,
    path: eventPath(award.event),
    prize_title: award.prize.title,
    reason: payload?.reason ?? award.reason ?? null,
    can_claim: canChoose(award.status, getPhase(award.event, now)),
    game_name: award.choice?.app_name ?? null,
  };
}

/** The notification's parsed payload, or null when it has none (or is malformed). */
export function eventPayloadOf(notification) {
  const schema = notificationPayloadSchemas[notification.type];
  if (!schema || notification.payload == null) return null;
  const parsed = schema.safeParse(notification.payload);
  return parsed.success ? parsed.data : null;
}

export const awardIdOf = (notification) => eventPayloadOf(notification)?.event_award_id ?? null;

/** Batch-load the awards the event notifications refer to: id → award with event and prize. */
export async function loadNotificationAwards(db, notifications) {
  const ids = [...new Set(notifications.map(awardIdOf).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const awards = await db.eventAward.findMany({ where: { id: { in: ids } }, include: { event: true, prize: true } });
  return new Map(awards.map((a) => [a.id, a]));
}

export function createNotifier() {
  const pending = [];
  return {
    /** @param award - an award row including `event` and `prize` */
    async notifyAward(tx, award, type) {
      const withReason = type === "event_award_rejected" || type === "event_award_forfeited";
      const payload = notificationPayloadSchemas[type].parse({ event_award_id: award.id, ...(withReason ? { reason: award.reason } : {}) });
      const row = await tx.notification.create({
        data: { user_id: award.user_id, actor_id: SYSTEM_USER_ID, type, payload },
      });
      pending.push({ row, award, type, payload });
    },
    /** Call after commit. */
    flush() {
      for (const { row, award, type, payload } of pending) {
        broadcastToUser(row.user_id, "notification", {
          id: row.id,
          type,
          actor: { id: SYSTEM_USER_ID, name: "Администрация", avatar: avatarFor("Администрация") },
          shoutId: null,
          commentId: null,
          isRead: false,
          timestamp: utcTimestamp(row.created_at),
          snippet: "",
          event: eventNotificationPart(award, new Date(), payload),
        });
      }
      pending.length = 0;
    },
  };
}
