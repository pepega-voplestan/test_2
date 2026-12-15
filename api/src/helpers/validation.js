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

export const eventFrontendSchema = z.enum(FRONTENDS, { message: "Неизвестное оформление события" }).nullable();

const isoDate = z.string().datetime({ offset: true, message: "Неверная дата" });

/** Absent key = condition off; `null` = on but its value is not set yet, which blocks setting a start. */
export const eventEligibilitySchema = z.object({
  registered_before: isoDate.nullable().optional(),
  min_shouts: z.number().int().min(0).max(100000).nullable().optional(),
}).strict();

const steamProfileUrl = z.string().max(300).refine(
  (v) => validateSocialUrl("steam", v).valid,
  { message: "Нужна ссылка на профиль Steam (steamcommunity.com/id/… или /profiles/…)" },
).transform((v) => normalizeSocialUrl("steam", v));

/** The «Участие» section of «Настроить». */
export const eventParticipationSchema = z.object({
  top_list_size: z.number().int().min(0, { message: "Размер топа: от 0 до 50" }).max(50, { message: "Размер топа: от 0 до 50" }),
  gifting_profile_url: steamProfileUrl.nullable(),
}).strict();

export const STEAM_PROFILE_HINT = "Нужна ссылка вида steamcommunity.com/profiles/7656119… — её видно в адресной строке, если в настройках Steam скрыт пользовательский адрес, или на steamid.io";

// Only the numeric form: one account has exactly one such link, so the same Steam
// account cannot join twice under two different addresses (FR-042).
const STEAM_ID64_PATH = /^\/profiles\/(7656119\d{10})\/?$/;

/**
 * A participant's Steam link: the profile editor's Steam checks, then the profiles/ form.
 * @returns {{ ok: true, url: string, steamId: string } | { ok: false, error: string }}
 */
export function parseSteamProfileLink(raw) {
  const input = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  const check = validateSocialUrl("steam", input);
  if (!check.valid) return { ok: false, error: check.error };
  const url = normalizeSocialUrl("steam", input);
  const match = new URL(url).pathname.match(STEAM_ID64_PATH);
  if (!match) return { ok: false, error: STEAM_PROFILE_HINT };
  return { ok: true, url: `https://steamcommunity.com/profiles/${match[1]}`, steamId: match[1] };
}

/** Join, the user's link change and the admin «Сменить профиль Steam». Parses to `{ url, steam_id }`. */
export const steamProfileBodySchema = z.object({
  steam_url: z.string().trim().min(1, { message: "Укажите ссылку на профиль Steam" }).max(300, { message: "Слишком длинная ссылка" }),
}).transform((body, ctx) => {
  const parsed = parseSteamProfileLink(body.steam_url);
  if (!parsed.ok) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, message: parsed.error, path: ["steam_url"] });
    return z.NEVER;
  }
  return { url: parsed.url, steam_id: parsed.steamId };
});

export const prizeAwardRuleSchema = z.discriminatedUnion("type", [
  z.object({ type: z.literal("milestone"), threshold: z.number().int().min(1, { message: "Порог — не меньше 1 очка" }) }).strict(),
  z.object({ type: z.literal("top"), rank: z.number().int().min(1, { message: "Место — не меньше 1" }).max(100) }).strict(),
]);

/** One prize row of the admin form. `id` is present for an existing prize (upsert by id). */
export const prizeFormSchema = z.object({
  id: z.string().uuid().optional(),
  kind: z.string().min(1),
  title: z.string().trim().min(1, { message: "Укажите название приза" }).max(120, { message: "Название приза: до 120 символов" }),
  quantity: z.number().int().min(1, { message: "Количество — не меньше 1, или пусто для безлимита" }).nullable(),
  price_cap_minor: z.number().int().min(1, { message: "Лимит цены — больше нуля" }).max(10_000_000),
  currency: z.string().regex(/^[A-Z]{3}$/, { message: "Валюта: три заглавные буквы, например EUR" }),
  award_rule: prizeAwardRuleSchema,
  meta: z.record(z.unknown()).default({}),
}).strict();

export const actBodySchema = z.object({
  idempotency_key: z.string().uuid({ message: "Неверный ключ запроса" }),
  input: z.record(z.unknown()).default({}),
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
