import { dirname, join } from "path";
import { fileURLToPath } from "url";
import AdminJS, { ComponentLoader } from "adminjs";
import AdminJSExpress from "@adminjs/express";
import express from "express";
import { Database, Resource, getModelByName } from "@adminjs/prisma";
import { Prisma } from "@prisma/client";
import { prisma } from "./db.js";
import { createLogger } from "./logger.js";
import { getClientStats, broadcast } from "./sse.js";
import { verifyPassword } from "./auth.js";
import { eventResources, EVENT_TRANSLATIONS } from "./admin-event-resources.js";

AdminJS.registerAdapter({ Database, Resource });

const log = createLogger("admin");

const __dirname = dirname(fileURLToPath(import.meta.url));
const componentLoader = new ComponentLoader();
const Components = {
  Dashboard: componentLoader.add("Dashboard", join(__dirname, "admin-dashboard")),
  EventEditor: componentLoader.add("EventEditor", join(__dirname, "admin-event-editor")),
  EventQueue: componentLoader.add("EventQueue", join(__dirname, "admin-event-queue")),
  EventReasonForm: componentLoader.add("EventReasonForm", join(__dirname, "admin-event-reason")),
  DateMsk: componentLoader.add("DateMsk", join(__dirname, "admin-date-msk")),
  ExternalLink: componentLoader.add("ExternalLink", join(__dirname, "admin-external-link")),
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
    log.error({ err }, "session stats failed");
    return null;
  }
}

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
                    log.info({ targetUserId: userId, shouts, comments }, "user banned, content hidden");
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
                    log.info({ targetUserId: userId, shouts, comments }, "user unbanned, content restored");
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

      ...eventResources(Components),
    ],
    componentLoader,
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
        };
      },
    },
    locale: { language: "en", availableLanguages: ["en"], translations: { en: EVENT_TRANSLATIONS } },
    assets: { styles: ["/admin/custom/admin.css"] },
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
        const valid = email === ADMIN_EMAIL && (await verifyPassword(password, ADMIN_PASSWORD_HASH));
        log.info(valid ? "admin login" : "admin login refused");
        if (!valid) return null;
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

  // Served outside the AdminJS router so the stylesheet also loads on its login page.
  const adminAssets = express.static(join(__dirname, "admin-assets"), { maxAge: "1h" });
  return { admin, adminRouter, adminAssets };
}
