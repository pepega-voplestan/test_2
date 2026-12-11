import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AdminJS, { ComponentLoader, ValidationError } from "adminjs";
import AdminJSExpress from "@adminjs/express";
import { Database, Resource, getModelByName } from "@adminjs/prisma";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { getClientStats, broadcast } from "./sse.js";
import { verifyPassword } from "./auth.js";
import * as campaignActions from "./admin-campaign-actions.js";

AdminJS.registerAdapter({ Database, Resource });

const __dirname = dirname(fileURLToPath(import.meta.url));
const componentLoader = new ComponentLoader();
const THEME_CSS = "theme.css";
const Components = {
  Dashboard: componentLoader.add("Dashboard", join(__dirname, "admin-dashboard")),
  CampaignOverview: componentLoader.add("CampaignOverview", join(__dirname, "admin-campaigns")),
  SendBackForm: componentLoader.add("SendBackForm", join(__dirname, "admin-send-back")),
};

let _dashRedis = null;
async function getSessionStats() {
  try {
    if (!_dashRedis) {
      const { createClient } = await import("redis");
      _dashRedis = createClient({
        socket: {
          host: process.env.REDIS_HOST || "localhost",
          port: Number(process.env.REDIS_PORT) || 6379,
        },
      });
      await _dashRedis.connect();
    }

    const keys = [];
    let cursor = '0';
    do {
      const result = await _dashRedis.scan(cursor, { MATCH: "sess:*", COUNT: 100 });
      cursor = String(result.cursor);
      keys.push(...result.keys);
    } while (cursor !== '0');

    const total = keys.length;
    const userIds = new Set();
    if (keys.length > 0) {
      const values = await _dashRedis.mGet(keys);
      for (const v of values) {
        if (!v) continue;
        try {
          const parsed = JSON.parse(v);
          if (parsed?.user?.id) userIds.add(parsed.user.id);
        } catch { /* invalid session JSON */ }
      }
    }
    return { total, unique: userIds.size };
  } catch (err) {
    console.error("[Admin] Session stats error:", err.message);
    return null;
  }
}

/* ───────────────────────── Winter Sale Wheel helpers ─────────────────────────
   Every handler catches its own errors: an uncaught error here exits the process in
   production. The actions themselves live in admin-campaign-actions.js. */

/**
 * `isVisible(params)` hides a button when it does not apply to the record's current state (the
 * action itself still re-checks). With a `component`, the action is a form: GET renders it and only
 * the POST runs, with the form's fields passed to `run`.
 */
function campaignRecordAction({ label, icon, run, idKey = "claimId", guard, isVisible, component = false }) {
  return {
    actionType: "record",
    label,
    icon,
    component,
    ...(guard ? { guard } : {}),
    ...(isVisible ? { isVisible: ({ record }) => !record || isVisible(record.params) } : {}),
    handler: async (request, response, context) => {
      const { record, resource, currentAdmin, h } = context;
      if (component && request.method !== "post") return { record: record.toJSON(currentAdmin) };
      let result;
      try {
        result = await run({ ...(request.payload ?? {}), [idKey]: record.params.id, admin: currentAdmin?.email ?? "admin" });
      } catch (err) {
        console.error(`[Admin] Wheel action "${label}" failed:`, err);
        result = { ok: false, message: "Не удалось выполнить действие — подробности в логах сервера" };
      }
      return {
        record: record.toJSON(currentAdmin),
        redirectUrl: h.recordActionUrl({
          resourceId: resource._decorated?.id() || resource.id(),
          recordId: record.params.id,
          actionName: "show",
        }),
        notice: { message: result.message, type: result.ok ? "success" : "error" },
      };
    },
  };
}

/** Settings (event, outcomes, tiers) freeze at the start (FR-035); every edit is audited (FR-036). */
function frozenCampaignSettings(resourceName) {
  // AdminJS names the relation field `campaign` (not the `campaign_id` column) in payloads and params.
  const campaignIdOf = (request, context) =>
    resourceName === "Campaign"
      ? context.record?.params?.id
      : request.payload?.campaign ?? context.record?.params?.campaign ?? request.payload?.campaign_id ?? context.record?.params?.campaign_id;

  const before = async (request, context) => {
    if (request.method !== "post") return request;
    let blocker;
    try {
      blocker = await campaignActions.settingsEditBlocker({
        campaignId: campaignIdOf(request, context),
        settings: resourceName === "Campaign" ? { ...context.record?.params, ...request.payload } : null,
      });
    } catch (err) {
      console.error(`[Admin] Wheel settings check failed for ${resourceName}:`, err);
      blocker = "Не удалось проверить, можно ли менять настройки — попробуйте ещё раз";
    }
    if (blocker) throw new ValidationError({}, { message: blocker });
    context.settingsBefore = context.record?.params ?? null;
    return request;
  };

  const after = async (response, request, context) => {
    if (request.method !== "post" || !response.record?.params?.id || response.record.errors?.length) return response;
    try {
      const params = response.record.params;
      await campaignActions.auditSettingsEdit({
        campaignId: resourceName === "Campaign" ? params.id : params.campaign ?? params.campaign_id,
        admin: context.currentAdmin?.email ?? "admin",
        resource: resourceName,
        targetId: params.id,
        before: context.settingsBefore ?? null,
        after: params,
      });
    } catch (err) {
      console.error(`[Admin] Wheel settings audit failed for ${resourceName}:`, err);
    }
    return response;
  };

  return { new: { before, after }, edit: { before, after }, delete: { isAccessible: false }, bulkDelete: { isAccessible: false } };
}

/** Readable claim columns (player, points, prize, game, price vs cap) for the list and show pages. */
async function withClaimColumns(response) {
  try {
    await campaignActions.decorateClaims(response.records ?? (response.record ? [response.record] : []));
  } catch (err) {
    console.error("[Admin] Campaign claim columns failed:", err);
  }
  return response;
}

/** Usernames instead of ids: `user` relation → `owner`, flag `user_ids` → `players`. */
// Mirrors TIMING_MIN_DAYS in workers/src/jobs/campaign-tick.ts.
const FLAG_EXPLANATION =
  "Эти аккаунты крутили колесо в одну и ту же минуту не меньше 5 дней — возможно, ими управляет один человек. " +
  "Сигнал ничего не блокирует. Сравните профили (даты регистрации, вопли, Steam); если совпадение случайное, " +
  "нажмите «Проверено — всё в порядке». Если это мультиаккаунт — заблокируйте лишние аккаунты, их заявки станут недействительными.";

async function withUsernames(response) {
  try {
    const records = response.records ?? (response.record ? [response.record] : []);
    const idsOf = (r) => [r.params.user, ...Object.keys(r.params).filter((k) => k.startsWith("user_ids.")).map((k) => r.params[k])].filter(Boolean);
    const ids = [...new Set(records.flatMap(idsOf))];
    if (ids.length === 0) return response;
    const users = await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, is_banned: true } });
    const name = new Map(users.map((u) => [u.id, u.is_banned ? `${u.username} (Заблокирован)` : u.username]));
    for (const r of records) {
      if (r.params.user) r.params.owner = name.get(r.params.user) ?? r.params.user;
      const flagged = Object.keys(r.params).filter((k) => k.startsWith("user_ids.")).map((k) => name.get(r.params[k]) ?? r.params[k]);
      if (flagged.length) {
        r.params.players = flagged.join(", ");
        r.params.explanation = FLAG_EXPLANATION;
      }
    }
  } catch (err) {
    console.error("[Admin] Campaign usernames lookup failed:", err);
  }
  return response;
}

const CLAIM_STATUS_VALUES = [
  { value: "open", label: "Открыта" },
  { value: "locked", label: "Зафиксирована" },
  { value: "sent_back", label: "Ждёт новую игру" },
  { value: "delivered", label: "Вручена" },
  { value: "forfeited", label: "Сгорела" },
];

const NAV_MAIN = { name: "Зимнее колесо", icon: "Gift" };

// AdminJS hands booleans back as true/"true" depending on the path, so compare loosely.
const isTrue = (v) => v === true || v === "true";
const isActiveClaim = (p) => !["delivered", "forfeited"].includes(p.status);
const NAV_DATA = { name: "Зимнее колесо — данные", icon: "Settings" };

const virtualText = (list = true) => ({ type: "string", isVisible: { list, show: true, edit: false, filter: false } });

const READ_ONLY_ACTIONS = {
  new: { isAccessible: false },
  edit: { isAccessible: false },
  delete: { isAccessible: false },
  bulkDelete: { isAccessible: false },
};

const CLAIM_EDITABLE = ["reason", "profile_checked_note"];

export async function setupAdmin() {
  // ── Validate required env vars ──
  const ADMIN_EMAIL = process.env.ADMIN_EMAIL;
  const ADMIN_PASSWORD_HASH = process.env.ADMIN_PASSWORD_HASH;
  const ADMIN_COOKIE_SECRET = process.env.ADMIN_COOKIE_SECRET;

  if (!ADMIN_EMAIL) throw new Error("ADMIN_EMAIL env var is required");
  if (!ADMIN_PASSWORD_HASH) throw new Error("ADMIN_PASSWORD_HASH env var is required");
  if (!ADMIN_COOKIE_SECRET) throw new Error("ADMIN_COOKIE_SECRET env var is required");
  if (ADMIN_COOKIE_SECRET.length < 32) throw new Error("ADMIN_COOKIE_SECRET must be at least 32 characters");

  const admin = new AdminJS({
    rootPath: "/admin",
    loginPath: "/admin/login",
    logoutPath: "/admin/logout",
    resources: [
      // ── Users: view, ban/unban via edit ──
      {
        resource: { model: getModelByName("User"), client: prisma },
        options: {
          navigation: { name: "Пользователи", icon: "User" },
          sort: { sortBy: "created_at", direction: "desc" },
          properties: {
            password_hash: { isVisible: false },
            id: { isDisabled: true },
            created_at: { isDisabled: true },
          },
          actions: {
            new: { isAccessible: false },
            delete: { isAccessible: false },
            bulkDelete: { isAccessible: false },
            // ── Related record actions: redirect to filtered list views ──
            viewShouts: {
              actionType: "record",
              label: "Вопли →",
              icon: "Document",
              component: false,
              handler: async (request, response, context) => {
                const userId = context.record.params.id;
                return {
                  record: context.record.toJSON(context.currentAdmin),
                  redirectUrl: `/admin/resources/Shout?filters.user=${userId}`,
                };
              },
            },
            viewComments: {
              actionType: "record",
              label: "Комменты →",
              icon: "MessageCircle",
              component: false,
              handler: async (request, response, context) => {
                const userId = context.record.params.id;
                return {
                  record: context.record.toJSON(context.currentAdmin),
                  redirectUrl: `/admin/resources/Comment?filters.user=${userId}`,
                };
              },
            },
            viewMedia: {
              actionType: "record",
              label: "Медиа →",
              icon: "Image",
              component: false,
              handler: async (request, response, context) => {
                const userId = context.record.params.id;
                return {
                  record: context.record.toJSON(context.currentAdmin),
                  redirectUrl: `/admin/resources/Media?filters.user=${userId}`,
                };
              },
            },
            viewSocials: {
              actionType: "record",
              label: "Соц. сети →",
              icon: "Link",
              component: false,
              handler: async (request, response, context) => {
                const userId = context.record.params.id;
                return {
                  record: context.record.toJSON(context.currentAdmin),
                  redirectUrl: `/admin/resources/Social?filters.user_id=${userId}`,
                };
              },
            },
            edit: {
              before: async (request, context) => {
                // On save, snapshot the current is_banned before the update
                if (request.method === "post") {
                  const userId = context.record?.params?.id;
                  if (userId) {
                    const user = await prisma.user.findUnique({
                      where: { id: userId },
                      select: { is_banned: true },
                    });
                    request.params._prevIsBanned = user?.is_banned ?? 0;
                  }
                }
                return request;
              },
              after: async (response, request, _context) => {
                if (request.method !== "post") return response;

                const record = response.record;
                if (!record || !record.params) return response;

                const userId = record.params.id;
                const isBanned = Number(record.params.is_banned);
                const prev = Number(request.params._prevIsBanned ?? 0);

                if (prev !== isBanned) {
                  if (isBanned === 1 && prev === 0) {
                    // BANNED: soft-delete all user's active content with marker 2
                    const { count: shouts } = await prisma.shout.updateMany({
                      where: { user_id: userId, is_deleted: 0 },
                      data: { is_deleted: 2 },
                    });
                    const { count: comments } = await prisma.comment.updateMany({
                      where: { user_id: userId, is_deleted: 0 },
                      data: { is_deleted: 2 },
                    });
                    console.log(`[Admin] Banned user ${userId}: hid ${shouts} shouts, ${comments} comments`);
                  } else if (isBanned === 0 && prev === 1) {
                    // UNBANNED: restore only ban-deleted content (is_deleted = 2)
                    const { count: shouts } = await prisma.shout.updateMany({
                      where: { user_id: userId, is_deleted: 2 },
                      data: { is_deleted: 0 },
                    });
                    const { count: comments } = await prisma.comment.updateMany({
                      where: { user_id: userId, is_deleted: 2 },
                      data: { is_deleted: 0 },
                    });
                    console.log(`[Admin] Unbanned user ${userId}: restored ${shouts} shouts, ${comments} comments`);
                  }
                }
                return response;
              },
            },
          },
        },
      },

      // ── Shouts: soft-delete (default), restore ──
      {
        resource: { model: getModelByName("Shout"), client: prisma },
        options: {
          navigation: { name: "Контент", icon: "Document" },
          sort: { sortBy: "created_at", direction: "desc" },
          properties: {
            content: { type: "textarea" },
            id: { isDisabled: true },
            created_at: { isDisabled: true },
            is_pinned: {
              type: "number",
              description: "1 = закреплённый вопль (отображается первым в ленте)",
            },
          },
          actions: {
            bulkDelete: { isAccessible: false },
            edit: {
              after: async (response, request, context) => {
                if (request.method !== 'post') return response;
                const shoutId = context.record?.params?.id;
                if (!shoutId) return response;
                const newPin = parseInt(request.payload?.is_pinned ?? '0', 10);
                broadcast(newPin === 1 ? 'pin_shout' : 'unpin_shout', { shoutId });
                return response;
              },
            },
            // Default delete → soft-delete
            delete: {
              handler: async (request, response, context) => {
                const { record, resource, h } = context;
                await prisma.shout.update({
                  where: { id: record.params.id },
                  data: { is_deleted: 1 },
                });
                await prisma.comment.updateMany({
                  where: { shout_id: record.params.id },
                  data: { is_deleted: 1 },
                });
                return {
                  record: record.toJSON(context.currentAdmin),
                  redirectUrl: h.resourceUrl({
                    resourceId:
                      resource._decorated?.id() || resource.id(),
                  }),
                  notice: {
                    message: "Вопль скрыт (soft-delete)",
                    type: "success",
                  },
                };
              },
            },
            // Restore soft-deleted shout
            restore: {
              actionType: "record",
              label: "Восстановить",
              component: false,
              guard: "Восстановить этот вопль?",
              handler: async (request, response, context) => {
                const { record, resource, h } = context;
                await prisma.shout.update({
                  where: { id: record.params.id },
                  data: { is_deleted: 0 },
                });
                return {
                  record: record.toJSON(context.currentAdmin),
                  redirectUrl: h.resourceUrl({
                    resourceId:
                      resource._decorated?.id() || resource.id(),
                  }),
                  notice: {
                    message: "Вопль восстановлен",
                    type: "success",
                  },
                };
              },
            },
          },
        },
      },

      // ── Comments: soft-delete (default), restore ──
      {
        resource: { model: getModelByName("Comment"), client: prisma },
        options: {
          navigation: { name: "Контент", icon: "Document" },
          sort: { sortBy: "created_at", direction: "desc" },
          properties: {
            content: { type: "textarea" },
            id: { isDisabled: true },
            created_at: { isDisabled: true },
          },
          actions: {
            bulkDelete: { isAccessible: false },
            delete: {
              handler: async (request, response, context) => {
                const { record, resource, h } = context;
                await prisma.comment.update({
                  where: { id: record.params.id },
                  data: { is_deleted: 1 },
                });
                return {
                  record: record.toJSON(context.currentAdmin),
                  redirectUrl: h.resourceUrl({
                    resourceId:
                      resource._decorated?.id() || resource.id(),
                  }),
                  notice: {
                    message: "Комментарий скрыт (soft-delete)",
                    type: "success",
                  },
                };
              },
            },
            restore: {
              actionType: "record",
              label: "Восстановить",
              component: false,
              guard: "Восстановить этот комментарий?",
              handler: async (request, response, context) => {
                const { record, resource, h } = context;
                await prisma.comment.update({
                  where: { id: record.params.id },
                  data: { is_deleted: 0 },
                });
                return {
                  record: record.toJSON(context.currentAdmin),
                  redirectUrl: h.resourceUrl({
                    resourceId:
                      resource._decorated?.id() || resource.id(),
                  }),
                  notice: {
                    message: "Комментарий восстановлен",
                    type: "success",
                  },
                };
              },
            },
          },
        },
      },

      // ── Media: read-only. Ownership is via shout_media/comment_media (feature 006) —
      // there is no direct Shout/Comment relation to this model, so AdminJS shows no
      // automatic "belongs to" back-reference here; check the join tables directly. ──
      {
        resource: { model: getModelByName("Media"), client: prisma },
        options: {
          navigation: { name: "Контент", icon: "Document" },
          sort: { sortBy: "created_at", direction: "desc" },
          properties: {
            id: { isDisabled: true },
            created_at: { isDisabled: true },
          },
          actions: {
            delete: { isAccessible: false },
            bulkDelete: { isAccessible: false },
          },
        },
      },

      // ── Announcements: structured release notes (markdown body) ──
      {
        resource: { model: getModelByName("Announcement"), client: prisma },
        options: {
          navigation: { name: "Контент", icon: "Document" },
          sort: { sortBy: "created_at", direction: "desc" },
          listProperties: ["title", "is_deleted", "created_at"],
          filterProperties: ["title", "is_deleted"],
          properties: {
            title: {
              description: "Заголовок объявления, например «Социальные ссылки в профиле»",
            },
            content: {
              type: "textarea",
              description: "Текст объявления в формате Markdown (поддерживается **жирный**, _курсив_, списки, `код`, ссылки)",
            },
            id: { isDisabled: true },
            created_at: { isDisabled: true },
            is_deleted: { isDisabled: true },
          },
          actions: {
            bulkDelete: { isAccessible: false },
            delete: {
              handler: async (request, response, context) => {
                const { record, resource, h } = context;
                await prisma.announcement.update({
                  where: { id: record.params.id },
                  data: { is_deleted: 1 },
                });
                return {
                  record: record.toJSON(context.currentAdmin),
                  redirectUrl: h.resourceUrl({
                    resourceId: resource._decorated?.id() || resource.id(),
                  }),
                  notice: {
                    message: "Раздел скрыт (soft-delete)",
                    type: "success",
                  },
                };
              },
            },
          },
        },
      },

      // ── Settings: edit value only, key is read-only ──
      {
        resource: { model: getModelByName("Setting"), client: prisma },
        options: {
          navigation: { name: "Настройки", icon: "Settings" },
          properties: {
            key: { isDisabled: true },
          },
          actions: {
            new: { isAccessible: false },
            delete: { isAccessible: false },
            bulkDelete: { isAccessible: false },
          },
        },
      },

      // ── Socials: view/edit user social links ──
      {
        resource: { model: getModelByName("Social"), client: prisma },
        options: {
          navigation: { name: "Пользователи", icon: "User" },
          sort: { sortBy: "created_at", direction: "desc" },
          properties: {
            id: { isDisabled: true },
            created_at: { isDisabled: true },
            updated_at: { isDisabled: true },
          },
          actions: {
            bulkDelete: { isAccessible: false },
          },
        },
      },

      // ── Campaigns (specs/013-winter-sale-wheel). Main group: what the admin acts on. ──
      {
        resource: { model: getModelByName("CampaignClaim"), client: prisma },
        options: {
          navigation: NAV_MAIN,
          sort: { sortBy: "is_grand_prize", direction: "desc" },
          listProperties: ["owner", "status", "prize", "points", "game", "price", "profile_checked_at", "reason"],
          showProperties: ["owner", "status", "prize", "points", "game", "steam_app_url", "price", "price_checked_at", "steam_url", "profile_checked_at", "profile_checked_note", "reason", "handled_at", "created_at"],
          editProperties: ["reason", "profile_checked_note"],
          filterProperties: ["status", "is_grand_prize"],
          properties: {
            owner: virtualText(),
            prize: virtualText(),
            points: { type: "number", isVisible: { list: true, show: true, edit: false, filter: false } },
            game: virtualText(),
            price: virtualText(),
            status: { availableValues: CLAIM_STATUS_VALUES, isDisabled: true },
            steam_app_url: { type: "string" },
            steam_url: { type: "string" },
            reason: { type: "textarea" },
            profile_checked_note: { type: "textarea" },
          },
          actions: {
            new: { isAccessible: false },
            delete: { isAccessible: false },
            bulkDelete: { isAccessible: false },
            list: { after: withClaimColumns },
            show: { after: withClaimColumns },
            edit: {
              before: async (request) => {
                if (request.method === "post" && request.payload) {
                  request.payload = Object.fromEntries(Object.entries(request.payload).filter(([k]) => CLAIM_EDITABLE.includes(k)));
                }
                return request;
              },
            },
            checkAllPrices: {
              actionType: "resource",
              icon: "DollarSign",
              component: false,
              guard: "Проверить в Steam цену и название игры у всех открытых заявок? Это займёт до минуты.",
              handler: async (request, response, context) => {
                const { resource, currentAdmin, h } = context;
                let result;
                try {
                  result = await campaignActions.checkAllPrices({ admin: currentAdmin?.email ?? "admin" });
                } catch (err) {
                  console.error("[Admin] Bulk price check failed:", err);
                  result = { ok: false, message: "Не удалось проверить цены — подробности в логах сервера" };
                }
                return {
                  // A changing query string makes AdminJS refetch the list with the new prices.
                  redirectUrl: `${h.resourceUrl({ resourceId: resource._decorated?.id() || resource.id() })}?checked=${Date.now()}`,
                  notice: { message: result.message, type: result.ok ? "success" : "error" },
                };
              },
            },
            checkPrice: campaignRecordAction({
              label: "Проверить цену",
              icon: "DollarSign",
              run: campaignActions.checkPrice,
              isVisible: (p) => isActiveClaim(p) && !!p.steam_app_id,
            }),
            profileChecked: campaignRecordAction({
              label: "Профиль проверен",
              icon: "Check",
              run: campaignActions.markProfileChecked,
              isVisible: (p) => isActiveClaim(p) && !p.profile_checked_at,
            }),
            deliver: campaignRecordAction({
              label: "Вручено",
              icon: "Gift",
              run: campaignActions.deliver,
              guard: "Подарок действительно отправлен в Steam?",
              isVisible: (p) => p.status === "locked" && !!p.steam_app_id,
            }),
            sendBack: campaignRecordAction({
              label: "Вернуть на перевыбор",
              icon: "CornerUpLeft",
              run: campaignActions.sendBack,
              component: Components.SendBackForm,
              isVisible: (p) => p.status === "open" || p.status === "locked",
            }),
            handOverGrandPrize: campaignRecordAction({
              label: "Передать главный приз следующему",
              icon: "ArrowRight",
              run: campaignActions.handOverGrandPrize,
              guard: "Передать главный приз следующему по рейтингу?",
              isVisible: (p) => isActiveClaim(p) && isTrue(p.is_grand_prize),
            }),
          },
        },
      },
      {
        resource: { model: getModelByName("SteamLinkChangeRequest"), client: prisma },
        options: {
          navigation: NAV_MAIN,
          sort: { sortBy: "created_at", direction: "desc" },
          listProperties: ["owner", "status", "old_url", "new_url", "created_at"],
          filterProperties: ["status"],
          properties: {
            owner: virtualText(),
            status: { availableValues: [{ value: "pending", label: "Ждёт решения" }, { value: "approved", label: "Одобрен" }, { value: "rejected", label: "Отклонён" }, { value: "withdrawn", label: "Отозван пользователем" }] },
          },
          actions: {
            ...READ_ONLY_ACTIONS,
            list: { after: withUsernames },
            show: { after: withUsernames },
            approve: campaignRecordAction({ label: "Одобрить", icon: "Check", idKey: "requestId", run: campaignActions.approveSteamChange }),
            reject: campaignRecordAction({ label: "Отклонить", icon: "X", idKey: "requestId", run: campaignActions.rejectSteamChange }),
          },
        },
      },
      {
        resource: { model: getModelByName("CampaignFlag"), client: prisma },
        options: {
          navigation: NAV_MAIN,
          sort: { sortBy: "created_at", direction: "desc" },
          listProperties: ["players", "status", "created_at"],
          showProperties: ["explanation", "players", "status", "created_at"],
          filterProperties: ["status"],
          properties: {
            players: virtualText(),
            explanation: virtualText(false),
            status: { availableValues: [{ value: "open", label: "Ждёт проверки" }, { value: "resolved", label: "Проверено" }] },
          },
          actions: {
            ...READ_ONLY_ACTIONS,
            list: { after: withUsernames },
            show: { after: withUsernames },
            resolve: campaignRecordAction({
              label: "Проверено — всё в порядке",
              icon: "Check",
              idKey: "flagId",
              run: campaignActions.resolveFlag,
              isVisible: (p) => p.status === "open",
            }),
          },
        },
      },

      // ── Settings and logs: rarely needed, kept out of the main group. ──
      {
        resource: { model: getModelByName("Campaign"), client: prisma },
        options: {
          navigation: NAV_DATA,
          properties: { id: { isDisabled: true }, locked_at: { isDisabled: true }, closed_at: { isDisabled: true }, created_at: { isDisabled: true } },
          actions: frozenCampaignSettings("Campaign"),
        },
      },
      {
        resource: { model: getModelByName("CampaignOutcome"), client: prisma },
        options: {
          navigation: NAV_DATA,
          sort: { sortBy: "position", direction: "asc" },
          actions: frozenCampaignSettings("CampaignOutcome"),
        },
      },
      {
        resource: { model: getModelByName("CampaignTier"), client: prisma },
        options: {
          navigation: NAV_DATA,
          sort: { sortBy: "threshold", direction: "asc" },
          actions: frozenCampaignSettings("CampaignTier"),
        },
      },
      ...["CampaignPlay", "CampaignParticipant", "CampaignAuditLog", "CampaignMailLog"].map((name) => ({
        resource: { model: getModelByName(name), client: prisma },
        options: {
          navigation: NAV_DATA,
          sort: { sortBy: name === "CampaignParticipant" ? "first_play_at" : name === "CampaignMailLog" ? "sent_at" : "created_at", direction: "desc" },
          ...(name === "CampaignPlay" || name === "CampaignParticipant"
            ? { properties: { owner: virtualText() }, listProperties: ["owner", ...(name === "CampaignPlay" ? ["day", "points", "created_at"] : ["steam_url", "first_play_at"])] }
            : {}),
          actions: name === "CampaignPlay" || name === "CampaignParticipant"
            ? { ...READ_ONLY_ACTIONS, list: { after: withUsernames }, show: { after: withUsernames } }
            : READ_ONLY_ACTIONS,
        },
      })),

    ],
    pages: {
      campaigns: {
        label: "Кампании — обзор",
        icon: "Gift",
        component: Components.CampaignOverview,
        handler: async () => {
          try {
            return await campaignActions.campaignOverview();
          } catch (err) {
            console.error("[Admin] Wheel overview failed:", err);
            return { error: "Не удалось загрузить обзор — подробности в логах сервера" };
          }
        },
      },
    },
    componentLoader,
    locale: {
      language: "en",
      availableLanguages: ["en"],
      translations: {
        en: {
          labels: {
            CampaignClaim: "Заявки на подарки",
            SteamLinkChangeRequest: "Запросы смены Steam",
            CampaignFlag: "Подозрение на мультиаккаунты",
            Campaign: "Кампании",
            CampaignOutcome: "Сектора колеса",
            CampaignTier: "Уровни подарков",
            CampaignPlay: "Вращения",
            CampaignParticipant: "Участники",
            CampaignAuditLog: "Журнал действий",
            CampaignMailLog: "Журнал писем",
          },
          pages: { campaigns: "Обзор колеса" },
          resources: {
            CampaignClaim: {
              properties: {
                owner: "Игрок", status: "Статус", prize: "Приз", points: "Очки", game: "Игра", price: "Цена (EUR)",
                steam_app_url: "Ссылка на игру", steam_url: "Профиль Steam получателя", price_checked_at: "Цена проверена",
                profile_checked_at: "Профиль проверен", profile_checked_note: "Заметка о проверке", reason: "Причина перевыбора",
                handled_at: "Последнее действие", created_at: "Создана", is_grand_prize: "Главный приз",
              },
              actions: {
                checkAllPrices: "Проверить цены у всех", checkPrice: "Проверить цену", profileChecked: "Профиль проверен",
                deliver: "Вручено", sendBack: "Вернуть на перевыбор", handOverGrandPrize: "Передать главный приз следующему",
                edit: "Изменить заметку",
              },
            },
            SteamLinkChangeRequest: {
              properties: { owner: "Игрок", status: "Статус", old_url: "Было", new_url: "Стало", created_at: "Создан" },
              actions: { approve: "Одобрить", reject: "Отклонить" },
            },
            CampaignFlag: {
              properties: { players: "Аккаунты", explanation: "Что это значит", status: "Статус", created_at: "Создан" },
              actions: { resolve: "Проверено — всё в порядке" },
            },
            Campaign: {
              properties: { plays_per_day: "Вращений в день", claims_per_user: "Подарков на игрока", accounts_per_steam: "Аккаунтов на один Steam" },
            },
            CampaignPlay: { properties: { owner: "Игрок", day: "День (МСК)", points: "Очки", created_at: "Время" } },
            CampaignParticipant: { properties: { owner: "Игрок", steam_url: "Профиль Steam", first_play_at: "Первое вращение" } },
          },
        },
      },
    },
    dashboard: {
      component: Components.Dashboard,
      handler: async (request) => {
        const days = parseInt(request.query?.days, 10) || 30;

        // days=1 means "today UTC", days=7/30/90 means last N days, days=0 means all time
        let since;
        if (days === 1) {
          since = new Date().toISOString().slice(0, 10) + "T00:00:00.000Z";
        } else if (days > 0) {
          since = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
        } else {
          since = null;
        }

        const dateFilter = since ? { created_at: { gte: new Date(since) } } : {};

        const [users, shouts, comments, shoutLikes, commentLikes, media, sessions] = await Promise.all([
          prisma.user.count({ where: dateFilter }),
          prisma.shout.count({ where: { is_deleted: 0, ...dateFilter } }),
          prisma.comment.count({ where: { is_deleted: 0, ...dateFilter } }),
          prisma.shoutLike.count({ where: dateFilter }),
          prisma.commentLike.count({ where: dateFilter }),
          prisma.media.count({ where: dateFilter }),
          getSessionStats(),
        ]);

        // Timeline: group by date (last N days, or last 30 if "all time")
        const timelineDays = days > 1 ? Math.min(days, 90) : (days === 1 ? 1 : 30);
        const timelineSince = days === 1
          ? since
          : new Date(Date.now() - timelineDays * 24 * 60 * 60 * 1000).toISOString();

        const tsSince = new Date(timelineSince);
        const topCreatorsSinceFilter = since ? Prisma.sql`AND s.created_at >= ${new Date(since)}` : Prisma.empty;

        const [shoutsTimeline, commentsTimeline, shoutLikesTimeline, commentLikesTimeline, usersTimeline, topCreators] = await Promise.all([
          prisma.$queryRaw`SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') as date, COUNT(*) as count FROM shouts WHERE is_deleted = 0 AND created_at >= ${tsSince} GROUP BY created_at::date ORDER BY date`,
          prisma.$queryRaw`SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') as date, COUNT(*) as count FROM comments WHERE is_deleted = 0 AND created_at >= ${tsSince} GROUP BY created_at::date ORDER BY date`,
          prisma.$queryRaw`SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') as date, COUNT(*) as count FROM shout_likes WHERE created_at >= ${tsSince} GROUP BY created_at::date ORDER BY date`,
          prisma.$queryRaw`SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') as date, COUNT(*) as count FROM comment_likes WHERE created_at >= ${tsSince} GROUP BY created_at::date ORDER BY date`,
          prisma.$queryRaw`SELECT TO_CHAR(created_at::date, 'YYYY-MM-DD') as date, COUNT(*) as count FROM users WHERE created_at >= ${tsSince} GROUP BY created_at::date ORDER BY date`,
          prisma.$queryRaw`SELECT u.username as name, COUNT(*) as count FROM shouts s JOIN users u ON s.user_id = u.id WHERE s.is_deleted = 0 ${topCreatorsSinceFilter} GROUP BY s.user_id, u.username ORDER BY COUNT(*) DESC LIMIT 10`,
        ]);

        const toTimeline = (rows) => rows.map((r) => ({ date: r.date, count: Number(r.count) }));
        const mergeLikes = (sl, cl) => {
          const map = new Map();
          for (const r of sl) map.set(r.date, (map.get(r.date) || 0) + Number(r.count));
          for (const r of cl) map.set(r.date, (map.get(r.date) || 0) + Number(r.count));
          return [...map.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([date, count]) => ({ date, count }));
        };

        return {
          totals: { users, shouts, comments, shoutLikes, commentLikes, media, sessions, live: await (async () => {
            const stats = getClientStats();
            const onlineUsers = stats.loggedInUserIds.length > 0
              ? await prisma.user.findMany({ where: { id: { in: stats.loggedInUserIds } }, select: { id: true, username: true } })
              : [];
            return { ...stats, onlineUsers };
          })() },
          timeline: {
            shouts: toTimeline(shoutsTimeline),
            comments: toTimeline(commentsTimeline),
            likes: mergeLikes(shoutLikesTimeline, commentLikesTimeline),
            users: toTimeline(usersTimeline),
          },
          topCreators: topCreators.map((r) => ({ name: r.name, count: Number(r.count) })),
          campaign: await campaignActions.campaignOverview().catch((err) => {
            console.error("[Admin] Campaign summary for dashboard failed:", err);
            return null;
          }),
        };
      },
    },
    // Served by app.js; see admin-theme.css for why.
    assets: { styles: [`/admin/${THEME_CSS}`] },
    branding: {
      companyName: "Вопли — Админ-панель",
      softwareBrothers: false,
    },
  });

  if (process.env.NODE_ENV === "production") {
    await admin.initialize?.();
  } else {
    await admin.watch?.();
  }

  const adminRouter = AdminJSExpress.buildAuthenticatedRouter(
    admin,
    {
      authenticate: async (email, password) => {
        if (email !== ADMIN_EMAIL) return null;
        const valid = await verifyPassword(password, ADMIN_PASSWORD_HASH);
        if (!valid) return null;
        console.log(`[Admin] Login: ${email}`);
        return { email };
      },
      cookieName: "adminjs",
      cookiePassword: ADMIN_COOKIE_SECRET,
    },
    null,
    {
      resave: false,
      saveUninitialized: false,
      secret: ADMIN_COOKIE_SECRET,
    }
  );

  return { admin, adminRouter, themeCss: { path: `/admin/${THEME_CSS}`, file: join(__dirname, "admin-theme.css") } };
}
