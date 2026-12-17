/**
 * Event notifications (FR-050). Rows are written inside the caller's transaction; the SSE
 * push happens only after commit (`flush`), so a rolled-back change never notifies anyone.
 * A notification points at its award through `payload.event_award_id`, with no FK: a
 * missing award just drops the event part, and a hidden event drops the link.
 */
import { broadcastToUser } from "../sse.js";
import { SYSTEM_USER_ID, SYSTEM_USER_NAME } from "../helpers/system-user.js";
import { utcTimestamp, avatarFor } from "../helpers/common.js";
import { notificationPayloadSchemas } from "../helpers/validation.js";
import { getPhase } from "./gate.js";
import { canChoose, OPEN_STATUSES } from "./award-transitions.js";

export const EVENT_NOTIFICATION_TYPES = ["event_award_pending", "event_award_rejected", "event_award_delivered", "event_award_forfeited"];

/**
 * The `event` part of the notification DTO, shared with GET /notifications. `award.event`
 * must carry `open_awards`. `payload` is the notification's own; its reason wins over the
 * award's, which a re-pick clears.
 */
export function eventNotificationPart(award, now = new Date(), payload = null) {
  const phase = getPhase(award.event, now);
  return {
    title: award.event.title,
    path: phase === "hidden" ? null : `/${award.event.slug}`,
    reward_title: award.reward.title,
    reason: payload?.reason ?? award.reason ?? null,
    can_choose: canChoose(award.status, phase),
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

/** Batch-load the awards the event notifications refer to: id → award, its event carrying `open_awards`. */
export async function loadNotificationAwards(db, notifications) {
  const ids = [...new Set(notifications.map(awardIdOf).filter(Boolean))];
  if (ids.length === 0) return new Map();
  const awards = await db.eventAward.findMany({ where: { id: { in: ids } }, include: { event: true } });
  const eventIds = [...new Set(awards.map((a) => a.event_id))];
  const open = await db.eventAward.groupBy({ by: ["event_id"], where: { event_id: { in: eventIds }, status: { in: OPEN_STATUSES } }, _count: { _all: true } });
  const openBy = new Map(open.map((o) => [o.event_id, o._count._all]));
  return new Map(awards.map((a) => [a.id, { ...a, event: { ...a.event, open_awards: openBy.get(a.event_id) ?? 0 } }]));
}

export function createNotifier() {
  const pending = [];
  return {
    /** @param award - an award row including `event`; counted here so the link reflects this change */
    async notifyAward(tx, award, type) {
      const withReason = type === "event_award_rejected" || type === "event_award_forfeited";
      const payload = notificationPayloadSchemas[type].parse({ event_award_id: award.id, ...(withReason ? { reason: award.reason } : {}) });
      const row = await tx.notification.create({ data: { user_id: award.user_id, actor_id: SYSTEM_USER_ID, type, payload } });
      const openAwards = await tx.eventAward.count({ where: { event_id: award.event_id, status: { in: OPEN_STATUSES } } });
      pending.push({ row, award: { ...award, event: { ...award.event, open_awards: openAwards } }, type, payload });
    },
    /** Call after commit. */
    flush() {
      for (const { row, award, type, payload } of pending) {
        broadcastToUser(row.user_id, "notification", {
          id: row.id,
          type,
          actor: { id: SYSTEM_USER_ID, name: SYSTEM_USER_NAME, avatar: avatarFor(SYSTEM_USER_NAME) },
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
