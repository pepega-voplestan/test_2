import { z } from "zod";
import crypto from "crypto";

export const SHOUT_MAX_LENGTH = 1000;
export const COMMENT_MAX_LENGTH = 400;

// Allowed: English, Russian letters, digits, dash, underscore, space (no leading/trailing spaces)
const USERNAME_RE = /^[A-Za-zА-Яа-яЁё0-9\-_ ]+$/;
const HAS_LATIN = /[A-Za-z]/;
const HAS_CYRILLIC = /[А-Яа-яЁё]/;
const usernameField = z.string().trim()
  .min(3, { message: "Имя пользователя: от 3 до 32 символов" })
  .max(32, { message: "Имя пользователя: от 3 до 32 символов" })
  .regex(USERNAME_RE, {
    message: "Имя может содержать только буквы, цифры, дефис, подчёркивание и пробел",
  })
  .refine(
    (val) => !(HAS_LATIN.test(val) && HAS_CYRILLIC.test(val)),
    { message: "Имя не может содержать одновременно латинские и кириллические буквы" }
  );
const NEWLINE_CHAR_COST = 40;

export function effectiveCharCount(text) {
  const normalized = text.replace(/@\[([^\]]+):[^\]]+\]/g, "@$1");
  const newlines = (normalized.match(/\n/g) || []).length;
  return normalized.length + newlines * (NEWLINE_CHAR_COST - 1);
}

export const registerSchema = z.object({
  username: usernameField,
  password: z.string().min(6).max(200),
  email: z.string().email().max(200),
});

export const loginSchema = z.object({
  login: z.string().min(1).max(200),
  password: z.string().min(1).max(200),
});

export const POLL_MAX_OPTIONS = 7;
export const POLL_OPTION_MAX_LENGTH = 144;

export const pollSchema = z.object({
  multi: z.boolean().default(false),
  options: z.array(z.string().min(1).max(POLL_OPTION_MAX_LENGTH))
    .min(2, { message: "Нужно хотя бы 2 варианта" })
    .max(POLL_MAX_OPTIONS, { message: `Максимум ${POLL_MAX_OPTIONS} вариантов` }),
});

export const shoutSchema = z.object({
  content: z.string().default("").refine(
    (val) => effectiveCharCount(val) <= SHOUT_MAX_LENGTH,
    { message: `Текст слишком длинный (макс. ${SHOUT_MAX_LENGTH} символов)` }
  ),
  mediaId: z.string().uuid().optional(),
  // Ordered gallery, max 5 (feature 006). Equivalent to `mediaId` when length 1.
  mediaIds: z.array(z.string().uuid()).min(1).max(5).optional(),
  youtubeUrl: z.string().max(500).optional(),
  visibilityTag: z.enum(["", "spoiler", "nsfw", "politics"]).optional(),
  poll: pollSchema.optional(),
});

export const commentSchema = z.object({
  content: z.string().default("").refine(
    (val) => effectiveCharCount(val) <= COMMENT_MAX_LENGTH,
    { message: `Текст слишком длинный (макс. ${COMMENT_MAX_LENGTH} символов)` }
  ),
  mediaId: z.string().uuid().optional(),
  // Ordered gallery, max 5 (feature 006). Equivalent to `mediaId` when length 1.
  mediaIds: z.array(z.string().uuid()).min(1).max(5).optional(),
  youtubeUrl: z.string().max(500).optional(),
  replyToId: z.string().uuid().nullable().optional(),
});

export const announcementSchema = z.object({
  title: z.string().min(1).max(200).trim(),
  content: z.string().min(1).max(10000),
  secret_key: z.string().min(1),
});

export const profileUpdateSchema = z.object({
  username: usernameField.optional(),
  avatar: z.string().max(500).optional(),
  currentPassword: z.string().min(1).optional(),
  newPassword: z.string().min(6).max(200).optional(),
  showNsfw: z.boolean().optional(),
  showPolitics: z.boolean().optional(),
});

export const emailChangeSchema = z.object({
  email: z.string().email().max(200),
});

export const sendCodeSchema = z.object({
  username: usernameField,
  password: z.string().min(6).max(200),
  email: z.string().email().max(200),
});

export const verifyCodeSchema = z.object({
  email: z.string().email().max(200),
  code: z.string().length(6),
});

export const forgotPasswordSchema = z.object({
  email: z.string().email().max(200),
});

export const resetPasswordSchema = z.object({
  email: z.string().email().max(200),
  code: z.string().length(6),
  newPassword: z.string().min(6).max(200),
});

// ── Email domain whitelist (feature 007) ─────────────────────────────────────
// New emails may only enter the system — at registration AND at email change —
// if their domain is on this static allow-list. This list is the single source
// of truth: to change the permitted domains, edit it here and redeploy.
// Backend-authoritative guard; see specs/007-email-whitelist. Not a Zod schema
// because the two flows return distinct Russian messages; runs after each flow's
// Zod `.email()` format validation.
export const ALLOWED_EMAIL_DOMAINS = new Set([
  "ya.ru", "ukr.net", "mail.ru", "bk.ru", "yandex.ru", "yandex.com",
  "rambler.ru", "gmail.com", "list.ru", "inbox.ru", "lenta.ru", "icloud.com",
  "outlook.com", "hotmail.com", "live.com", "i.ua", "meta.ua", "yahoo.com",
]);

/**
 * True iff `email`'s domain is on the approved allow-list. Case-insensitive,
 * exact full-domain match (no subdomain/superstring acceptance). Returns false
 * when no `@` is present. Assumes `email` already passed Zod `.email()` format
 * validation.
 * @param {string} email
 * @returns {boolean}
 */
export function isAllowedEmailDomain(email) {
  if (typeof email !== "string") return false;
  const normalized = email.trim().toLowerCase();
  const at = normalized.lastIndexOf("@");
  if (at === -1) return false;
  return ALLOWED_EMAIL_DOMAINS.has(normalized.slice(at + 1));
}

import { SOCIAL_TYPES, validateSocialUrl, normalizeSocialUrl } from "./socials.js";
import { FRONTENDS } from "../events/frontends.js";

export const socialTypeSchema = z.enum(SOCIAL_TYPES);

export const createSocialSchema = z.object({
  type: socialTypeSchema,
  url: z.string().min(1).max(500),
});

export const updateSocialSchema = z.object({
  url: z.string().min(1).max(500),
});

export const EDIT_WINDOW_MS = 60 * 1000; // 1 minute after creation

export const editContentSchema = z.object({
  content: z.string().min(1, { message: "Текст не может быть пустым" }).refine(
    (val) => effectiveCharCount(val) <= SHOUT_MAX_LENGTH,
    { message: `Текст слишком длинный (макс. ${SHOUT_MAX_LENGTH} символов)` }
  ),
});

export const editCommentSchema = z.object({
  content: z.string().min(1, { message: "Текст не может быть пустым" }).refine(
    (val) => effectiveCharCount(val) <= COMMENT_MAX_LENGTH,
    { message: `Текст слишком длинный (макс. ${COMMENT_MAX_LENGTH} символов)` }
  ),
});

export const CODE_EXPIRY_MINUTES = 10;
export const CODE_MAX_ATTEMPTS = 5;

export function generateCode() {
  return String(crypto.randomInt(100000, 999999));
}

const GIPHY_ID_RE = /^[A-Za-z0-9-]+$/;
const giphyIdField = z.string().min(1).max(100).regex(GIPHY_ID_RE, { message: "Некорректный ID GIF" });
const giphyUrlField = z.string().url().refine(
  (val) => { try { return new URL(val).hostname.endsWith(".giphy.com"); } catch { return false; } },
  { message: "Некорректный URL GIF" }
);

export const giphySearchSchema = z.object({
  q: z.string().min(1).max(100).trim(),
  limit: z.coerce.number().int().min(1).max(50).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const giphyTrendingSchema = z.object({
  limit: z.coerce.number().int().min(1).max(50).default(25),
  offset: z.coerce.number().int().min(0).default(0),
});

export const gifReferenceSchema = z.object({
  giphyId: giphyIdField,
  giphyUrl: giphyUrlField,
  giphyStill: giphyUrlField,
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

export const gifFavoriteSchema = z.object({
  giphyId: giphyIdField,
  giphyUrl: giphyUrlField,
  giphyStill: giphyUrlField,
  width: z.number().int().nonnegative(),
  height: z.number().int().nonnegative(),
});

export const giphyIdParamSchema = z.object({
  giphyId: giphyIdField,
});

// z.coerce.boolean() would read the string "false" as true.
const queryFlag = z.enum(["true", "false"]).default("false").transform((v) => v === "true");

export const commentsListSchema = z.object({
  sort: z.enum(["new", "old"]).default("new"),
  limit: z.coerce.number().int().min(1).max(100).default(40),
  cursor: z.string().datetime().optional(),
  excludeMine: queryFlag,
  excludeMyShouts: queryFlag,
});

export const GIF_FAVORITES_MAX = 500;
export const USER_GIFS_MAX = 30;

/* ───────────── Events platform (feature 014) ───────────── */

// An event is also reachable at /<slug>, so a slug must not shadow a site route.
export const RESERVED_EVENT_SLUGS = ["api", "media", "events", "profile", "shout", "assets", "u", "s", "search", "settings", "login", "register"];
// nginx matches `location /admin` and `location /workers` as prefixes, so `/admin-cup` would reach AdminJS.
export const RESERVED_EVENT_SLUG_PREFIXES = ["admin", "workers"];

export const eventSlugSchema = z.string()
  .regex(/^[a-z0-9-]{3,48}$/, { message: "Слаг: от 3 до 48 символов — латиница в нижнем регистре, цифры и дефис" })
  .refine((v) => !RESERVED_EVENT_SLUGS.includes(v), { message: "Этот адрес занят разделом сайта" })
  .refine((v) => !RESERVED_EVENT_SLUG_PREFIXES.some((p) => v.startsWith(p)), { message: "Адрес не может начинаться с admin или workers" });

export const eventFrontendSchema = z.enum(Object.keys(FRONTENDS), { message: "Неизвестное оформление события" }).nullable();

const isoDate = z.string().datetime({ offset: true, message: "Неверная дата" });

/** Absent key = condition off; `null` = on but its value is not set yet, which blocks setting a start. */
export const eventEligibilitySchema = z.object({
  registered_before: isoDate.nullable().optional(),
  min_shouts: z.number().int().min(0).max(100000).nullable().optional(),
}).strict();

export const STEAM_PROFILE_HINT = "Вставьте ссылку на профиль Steam, ник из неё (steamcommunity.com/id/ник) или SteamID64 (7656119…)";

const STEAM_ID64 = /^7656119\d{10}$/;
// Steam's custom profile address: letters, digits, _ and -, 2 to 32 characters.
const STEAM_VANITY = /^[A-Za-z0-9_-]{2,32}$/;

/**
 * A participant's Steam profile as typed: a profiles/ or id/ link, a bare SteamID64, or a bare
 * nickname (the id/ part). A nickname still has to be resolved to its SteamID64
 * (events/steam-profile.js): one account has exactly one, so it cannot join twice (FR-042).
 * @returns {{ ok: true, steamId: string } | { ok: true, vanity: string } | { ok: false, error: string }}
 */
export function parseSteamProfileLink(raw) {
  const text = raw.trim();
  if (STEAM_ID64.test(text)) return { ok: true, steamId: text };
  if (STEAM_VANITY.test(text)) return { ok: true, vanity: text };
  const input = /^https?:\/\//i.test(text) ? text : `https://${text}`;
  const check = validateSocialUrl("steam", input);
  if (!check.valid) return { ok: false, error: check.error };
  const [, kind, value] = new URL(normalizeSocialUrl("steam", input)).pathname.match(/^\/(id|profiles)\/([^/]+)$/) ?? [];
  if (kind === "profiles" && STEAM_ID64.test(value)) return { ok: true, steamId: value };
  if (kind === "id" && STEAM_VANITY.test(value)) return { ok: true, vanity: value };
  return { ok: false, error: STEAM_PROFILE_HINT };
}

/**
 * Join, the user's link change and the admin «Сменить профиль Steam». Parses to `{ steam_id }` or
 * `{ vanity }`; resolveSteamProfile turns the latter into the former.
 */
export const steamProfileBodySchema = z.object({
  steam_url: z.string().trim().min(1, { message: "Укажите ссылку на профиль Steam" }).max(300, { message: "Слишком длинная ссылка" }),
}).transform((body, ctx) => {
  const parsed = parseSteamProfileLink(body.steam_url);
  if (!parsed.ok) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error, path: ["steam_url"] });
    return z.NEVER;
  }
  return parsed.steamId ? { steam_id: parsed.steamId } : { vanity: parsed.vanity };
});

export const actBodySchema = z.object({
  idempotency_key: z.string().uuid({ message: "Неверный ключ запроса" }),
});

export const steamChoiceBodySchema = z.object({
  app_url: z.string().trim().min(1, { message: "Нужна ссылка на страницу игры в магазине Steam" }).max(500),
});

export const adminReasonSchema = z.string().trim().min(3, { message: "От 3 до 300 символов" }).max(300, { message: "От 3 до 300 символов" });

/** The `payload` of each notification type that has one. */
export const notificationPayloadSchemas = {
  event_award_pending: z.object({ event_award_id: z.string().uuid() }).strict(),
  // The reason is kept as sent: the award's own reason is cleared when the user re-picks.
  event_award_rejected: z.object({ event_award_id: z.string().uuid(), reason: z.string() }).strict(),
  event_award_delivered: z.object({ event_award_id: z.string().uuid() }).strict(),
  event_award_forfeited: z.object({ event_award_id: z.string().uuid(), reason: z.string() }).strict(),
};

/**
 * Russian fallback messages for admin forms, for issues a schema gives no message of its
 * own (Constitution §II). Pass as `safeParse(data, { errorMap: ruErrorMap })`.
 */
export function ruErrorMap(issue, ctx) {
  switch (issue.code) {
    case "invalid_type":
      return { message: issue.received === "undefined" || issue.received === "null" ? "Обязательное поле" : "Неверный тип значения" };
    case "too_small":
      if (issue.type === "string") return { message: `Не короче ${issue.minimum} симв.` };
      if (issue.type === "array") return { message: `Нужно не меньше ${issue.minimum} элем.` };
      return { message: `Не меньше ${issue.minimum}` };
    case "too_big":
      if (issue.type === "string") return { message: `Не длиннее ${issue.maximum} симв.` };
      if (issue.type === "array") return { message: `Не больше ${issue.maximum} элем.` };
      return { message: `Не больше ${issue.maximum}` };
    case "invalid_enum_value":
    case "invalid_union_discriminator":
    case "invalid_literal":
      return { message: "Недопустимое значение" };
    case "unrecognized_keys":
      return { message: `Неизвестные поля: ${issue.keys.join(", ")}` };
    case "invalid_string":
      return { message: issue.validation === "datetime" ? "Неверная дата" : "Неверный формат" };
    case "not_integer":
      return { message: "Нужно целое число" };
    default:
      return { message: ctx.defaultError === "Required" ? "Обязательное поле" : "Неверное значение" };
  }
}
