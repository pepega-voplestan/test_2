/** Convert a datetime value (Date object or legacy SQLite string) to ISO 8601 */
export function utcTimestamp(value) {
  if (!value) return value;
  if (value instanceof Date) return value.toISOString();
  const s = value.replace(" ", "T");
  return s.endsWith("Z") ? s : s + "Z";
}

/** Convert a JS Date to SQLite datetime format "YYYY-MM-DD HH:MM:SS" */
export function toSqliteDatetime(date = new Date()) {
  return date.toISOString().replace("T", " ").replace(/\.\d{3}Z$/, "");
}

export function avatarFor(username) {
  return `https://api.dicebear.com/7.x/thumbs/svg?seed=${encodeURIComponent(
    username
  )}`;
}

import { buildSnippet } from "./mentions.js";

export function resolveQuoteText(content, media) {
  const text = buildSnippet(content, { maxLen: 60 });
  if (text) return { text, mediaOnly: false };
  if (!media) return { text: "", mediaOnly: false };
  return { text: media.media_type === "image" ? "Прикрепленное изображение" : "Прикрепленное видео", mediaOnly: true };
}

/** Prisma select for a comment that will be shown as a reply quote (see buildCommentQuote). */
export const QUOTED_COMMENT_SELECT = {
  id: true,
  content: true,
  is_deleted: true,
  user: { select: { id: true, username: true } },
  galleryItems: {
    where: { position: 0 },
    select: { media: { select: { media_type: true } } },
  },
};

/** Reply-quote DTO for a comment row; a deleted comment (any is_deleted value) becomes a tombstone. */
export function buildCommentQuote(row) {
  if (row.is_deleted > 0) return { text: "Комментарий удалён", deleted: true, author: null };
  const media = row.galleryItems[0]?.media;
  return {
    ...resolveQuoteText(row.content, media),
    hasMedia: Boolean(media),
    deleted: false,
    author: { id: row.user.id, name: row.user.username },
  };
}

/** Wrap async Express handler to forward rejections to error middleware */
export const asyncHandler = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch(next);

export const ANNOUNCEMENTS_SECRET = process.env.ANNOUNCEMENTS_SECRET || "";
