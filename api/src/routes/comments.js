import { Router } from "express";
import crypto from "crypto";
import { prisma } from "../db.js";
import { requireAuth } from "../auth.js";
import { broadcast, broadcastToUser } from "../sse.js";
import { asyncHandler, utcTimestamp, QUOTED_COMMENT_SELECT, buildCommentQuote } from "../helpers/common.js";
import { extractMentionedUserIds, buildSnippet } from "../helpers/mentions.js";
import { commentSchema, editCommentSchema, commentsListSchema, COMMENT_MAX_LENGTH, EDIT_WINDOW_MS } from "../helpers/validation.js";
import { enrichComments, SHOUT_SUMMARY_SELECT, buildShoutSummary } from "../helpers/feed.js";
import { extractYouTubeId, fetchYouTubeMeta, buildMedia, buildGallery, isMediaReclaimed } from "../helpers/media.js";
import { attachMedia, resolveMediaIds, isMultiItemEligible, attachmentLimitMessage, reclaimedMediaMessage } from "../helpers/attachments.js";

const router = Router();


/* reply (create comment) */
router.post("/shouts/:id/replies", requireAuth, asyncHandler(async (req, res) => {
  const authCheck = await prisma.user.findUnique({ where: { id: req.session.user.id }, select: { is_banned: true } });
  if (authCheck?.is_banned) return res.status(403).json({ error: "Вы забанены!" });

  const parsed = commentSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    // Gallery cap is checked first: a too_big on `mediaIds` is about attachment
    // count, not characters, and must not borrow the length message.
    if (issue?.path?.[0] === "mediaIds") {
      return res.status(400).json({ error: attachmentLimitMessage() });
    }
    if (issue?.code === "custom" || issue?.code === "too_big") return res.status(400).json({ error: `Максимум ${COMMENT_MAX_LENGTH} символов` });
    return res.status(400).json({ error: "Ответ не может быть пустым" });
  }

  const shoutId = req.params.id;
  const parent = await prisma.shout.findFirst({
    where: { id: shoutId },
    select: SHOUT_SUMMARY_SELECT,
  });
  if (!parent)
    return res.status(404).json({ error: "Запись не найдена" });

  const { content, mediaId, mediaIds, youtubeUrl, replyToId } = parsed.data;

  // R1: the two attachment shapes are mutually exclusive
  if (mediaId && mediaIds) {
    return res.status(400).json({ error: "Некорректный запрос" });
  }

  const galleryIds = resolveMediaIds({ mediaId, mediaIds });

  // Must have content or media
  if (!content.trim() && !galleryIds && !youtubeUrl) {
    return res.status(400).json({ error: "Нужен текст или медиа" });
  }

  // R3: cannot have both a gallery and YouTube
  if (galleryIds && youtubeUrl) {
    return res.status(400).json({ error: "Можно прикрепить или изображение, или видео" });
  }

  // Validate reply_to if provided
  let referencedComment = null;
  if (replyToId) {
    referencedComment = await prisma.comment.findUnique({
      where: { id: replyToId },
      select: { ...QUOTED_COMMENT_SELECT, shout_id: true },
    });
    if (!referencedComment || referencedComment.shout_id !== shoutId) {
      return res.status(400).json({ error: "Комментарий для цитирования не найден" });
    }
  }

  let finalMediaId = null;
  let mediaDto = undefined;
  let galleryDto = undefined;
  let attachedIds = null;

  if (galleryIds) {
    // R6: no duplicates within one gallery
    if (new Set(galleryIds).size !== galleryIds.length) {
      return res.status(400).json({ error: "Нельзя прикрепить один файл дважды" });
    }

    // R4/R5. Attaching an already-existing Media row is never gated by
    // is_media_allowed — only *creating* new physically-stored media is
    // (upload.js, gifs.js's personal-upload route). A restricted user may still
    // reuse media they uploaded before the restriction was applied.
    const rows = await prisma.media.findMany({
      where: { id: { in: galleryIds } },
      select: { id: true, media_type: true, media_url: true, media_meta: true },
    });
    if (rows.length !== galleryIds.length) {
      return res.status(400).json({ error: "Медиа не найдено. Загрузите файл заново" });
    }
    // Feature 008: the media row survives reclaim but its files do not. Reject
    // the whole publish rather than silently dropping the attachment, so the
    // user is told instead of getting a post with a broken image (FR-013).
    if (rows.some((r) => isMediaReclaimed(r.media_meta))) {
      return res.status(400).json({ error: reclaimedMediaMessage() });
    }
    if (galleryIds.length > 1 && !rows.every((r) => isMultiItemEligible(r.media_type, r.media_meta))) {
      return res.status(400).json({ error: "В галерею можно добавить только изображения" });
    }

    // Preserve request order — findMany does not guarantee it.
    const byId = new Map(rows.map((r) => [r.id, r]));
    const ordered = galleryIds.map((gid) => byId.get(gid));

    attachedIds = galleryIds;
    finalMediaId = galleryIds[0];
    mediaDto = buildMedia(ordered[0]);
    galleryDto = buildGallery(ordered.map((m) => ({ media: m })));
  } else if (youtubeUrl) {
    const videoId = extractYouTubeId(youtubeUrl);
    if (!videoId) {
      return res.status(400).json({ error: "Некорректная YouTube ссылка" });
    }
    const ytMeta = await fetchYouTubeMeta(videoId);
    finalMediaId = crypto.randomUUID();
    await prisma.media.create({
      data: {
        id: finalMediaId,
        user_id: req.session.user.id,
        media_type: "youtube",
        media_url: videoId,
        media_meta: JSON.stringify(ytMeta),
      },
    });
    mediaDto = buildMedia({ media_type: "youtube", media_url: videoId, media_meta: JSON.stringify(ytMeta) });
    attachedIds = [finalMediaId];
  } else if (content) {
    // Auto-detect YouTube URL in content — unaffected by is_media_allowed,
    // since YouTube is a reference, not media physically stored on our server.
    const videoId = extractYouTubeId(content);
    if (videoId) {
      const ytMeta = await fetchYouTubeMeta(videoId);
      finalMediaId = crypto.randomUUID();
      await prisma.media.create({
        data: {
          id: finalMediaId,
          user_id: req.session.user.id,
          media_type: "youtube",
          media_url: videoId,
          media_meta: JSON.stringify(ytMeta),
        },
      });
      mediaDto = buildMedia({ media_type: "youtube", media_url: videoId, media_meta: JSON.stringify(ytMeta) });
      attachedIds = [finalMediaId];
    }
  }

  const id = crypto.randomUUID();
  // The attachment list shares the comment's transaction — every case (gallery,
  // video, YouTube) goes through the same call, there is no separate
  // single-attachment write path.
  await prisma.$transaction(async (tx) => {
    await tx.comment.create({
      data: {
        id,
        shout_id: shoutId,
        user_id: req.session.user.id,
        content,
        reply_to: replyToId ?? null,
      },
    });
    if (attachedIds) {
      await attachMedia(tx, "comment", id, attachedIds);
    }
  });

  const comment = await prisma.comment.findUnique({
    where: { id },
    include: {
      user: { select: { username: true, avatar: true, is_banned: true } },
      galleryItems: { include: { media: true }, orderBy: { position: "asc" } },
    },
  });

  const quote = referencedComment ? buildCommentQuote(referencedComment) : null;

  const commentDto = {
    id: comment.id,
    shoutId: comment.shout_id,
    user: {
      id: comment.user_id,
      name: comment.user.username,
      avatar: comment.user.avatar,
      isBanned: !!comment.user.is_banned,
    },
    content: comment.content,
    timestamp: utcTimestamp(comment.created_at),
    likes: 0,
    likedBy: [],
    replyToId: replyToId ?? null,
    quote,
    ...(comment.galleryItems[0] ? { media: buildMedia(comment.galleryItems[0].media) } : {}),
    // Also emitted here so SSE-delivered comments carry the gallery (research D10).
    ...(galleryDto ? { gallery: galleryDto } : {}),
  };

  console.log(`[Comments] Comment ${id} on shout ${shoutId} by ${req.session.user.name}, media=${finalMediaId || "none"}`);
  // `shout` lets a listener that never loaded the shout (comments feed) quote it
  // and decide by its author/tag whether to show the comment at all.
  broadcast("new_comment", {
    shoutId,
    commentId: id,
    userId: req.session.user.id,
    comment: commentDto,
    shout: buildShoutSummary(parent),
  });

  const rawMentionedIds = extractMentionedUserIds(content, req.session.user.id);
  // If the shout is deleted, suppress all notifications to its author
  const shoutDeleted = !!parent.is_deleted;
  const mentionedIds = shoutDeleted
    ? rawMentionedIds.filter(uid => uid !== parent.user_id)
    : rawMentionedIds;
  const now = new Date();
  const actor = { id: req.session.user.id, name: req.session.user.name, avatar: req.session.user.avatar };
  // Only spoiler the snippet if the comment's own content has inline spoilers;
  // the parent shout's visibility_tag does NOT spoiler comment notifications
  const snippet = buildSnippet(content);

  // The author of the comment being directly replied to (via replyToId) — may be null
  const replyCommentAuthorId = (referencedComment && !referencedComment.is_deleted && referencedComment.user.id !== req.session.user.id)
    ? referencedComment.user.id
    : null;

  // Collect all potential notification recipients and filter out those who ignore the actor
  const allRecipientIds = [...new Set([
    ...mentionedIds,
    ...(!shoutDeleted && parent.user_id !== req.session.user.id ? [parent.user_id] : []),
    ...(replyCommentAuthorId ? [replyCommentAuthorId] : []),
  ])];
  const ignoreRows = allRecipientIds.length > 0
    ? await prisma.ignoredUser.findMany({
        where: { owner_user_id: { in: allRecipientIds }, target_user_id: req.session.user.id },
        select: { owner_user_id: true },
      })
    : [];
  const ignoringSet = new Set(ignoreRows.map(r => r.owner_user_id));

  const filteredMentionIds = mentionedIds.filter(uid => !ignoringSet.has(uid));

  if (filteredMentionIds.length > 0) {
    const notificationRows = filteredMentionIds.map(uid => ({
      id: crypto.randomUUID(),
      user_id: uid,
      actor_id: req.session.user.id,
      type: "mention",
      shout_id: shoutId,
      comment_id: id,
      created_at: now,
    }));
    await prisma.notification.createMany({ data: notificationRows });
    for (const n of notificationRows) {
      broadcastToUser(n.user_id, "notification", {
        id: n.id,
        type: "mention",
        actor,
        shoutId: n.shout_id,
        commentId: n.comment_id,
        isRead: false,
        timestamp: utcTimestamp(now),
        snippet,
      });
    }
    console.log(`[Comments] Sent mention notifications for comment ${id} to ${filteredMentionIds.length} user(s)`);
  }

  // Notify shout author of the reply (skip if deleted, commenter is author, already mentioned, or ignoring actor)
  const shoutAuthorId = parent.user_id;
  const shoutAuthorGetsReply = !shoutDeleted && shoutAuthorId !== req.session.user.id && !mentionedIds.includes(shoutAuthorId) && !ignoringSet.has(shoutAuthorId);
  if (shoutAuthorGetsReply) {
    const replyNotifId = crypto.randomUUID();
    await prisma.notification.create({
      data: {
        id: replyNotifId,
        user_id: shoutAuthorId,
        actor_id: req.session.user.id,
        type: "reply",
        shout_id: shoutId,
        comment_id: id,
        created_at: now,
      },
    });
    broadcastToUser(shoutAuthorId, "notification", {
      id: replyNotifId,
      type: "reply",
      actor,
      shoutId,
      commentId: id,
      isRead: false,
      timestamp: utcTimestamp(now),
      snippet,
    });
    console.log(`[Comments] Sent reply notification for comment ${id} to shout author ${shoutAuthorId}`);
  }

  // Notify the directly-quoted comment's author (always, regardless of @mention in text)
  // Skip if: they're the same as shout author (already notified above), already getting a mention, or ignoring actor
  if (replyCommentAuthorId && !mentionedIds.includes(replyCommentAuthorId) && !ignoringSet.has(replyCommentAuthorId) && !(replyCommentAuthorId === shoutAuthorId && shoutAuthorGetsReply)) {
    const replyCommentNotifId = crypto.randomUUID();
    await prisma.notification.create({
      data: {
        id: replyCommentNotifId,
        user_id: replyCommentAuthorId,
        actor_id: req.session.user.id,
        type: "reply",
        shout_id: shoutId,
        comment_id: id,
        created_at: now,
      },
    });
    broadcastToUser(replyCommentAuthorId, "notification", {
      id: replyCommentNotifId,
      type: "reply",
      actor,
      shoutId,
      commentId: id,
      isRead: false,
      timestamp: utcTimestamp(now),
      snippet,
    });
    console.log(`[Comments] Sent reply notification for comment ${id} to quoted comment author ${replyCommentAuthorId}`);
  }

  res.json({
    ok: true,
    id,
    ...(mediaDto ? { media: mediaDto } : {}),
    // Mirrors the SSE payload so both delivery paths satisfy contract G1.
    ...(galleryDto ? { gallery: galleryDto } : {}),
    ...(quote ? { quote } : {}),
  });
}));

/* GET /comments — flat comment listing, cursor-paginated by created_at
 *   Query params:
 *     sort             — new (default) | old
 *     limit            — page size, default 40, max 100
 *     cursor           — ISO timestamp of the last comment on the previous page
 *     excludeMine      — true: drop the current user's own comments (auth required)
 *     excludeMyShouts  — true: drop comments on the current user's shouts (auth required)
 *   Comments on soft-deleted shouts are never listed.
 *   Response: { comments: [CommentDto & { shout: ShoutSummary }], hasMore, nextCursor }
 */
router.get("/comments", asyncHandler(async (req, res) => {
  const parsed = commentsListSchema.safeParse(req.query);
  if (!parsed.success) return res.status(400).json({ error: parsed.error.issues[0]?.message });

  const { sort, limit, cursor, excludeMine, excludeMyShouts } = parsed.data;
  const currentUserId = req.session?.user?.id ?? null;
  if ((excludeMine || excludeMyShouts) && !currentUserId) {
    return res.status(401).json({ error: "Unauthorized" });
  }

  const rows = await prisma.comment.findMany({
    where: {
      is_deleted: 0,
      ...(cursor ? { created_at: sort === "new" ? { lt: cursor } : { gt: cursor } } : {}),
      ...(excludeMine ? { user_id: { not: currentUserId } } : {}),
      shout: {
        is_deleted: 0,
        ...(excludeMyShouts ? { user_id: { not: currentUserId } } : {}),
      },
    },
    include: {
      user: { select: { username: true, avatar: true, is_banned: true } },
      shout: { select: SHOUT_SUMMARY_SELECT },
    },
    orderBy: { created_at: sort === "new" ? "desc" : "asc" },
    take: limit + 1,
  });

  const hasMore = rows.length > limit;
  const page = hasMore ? rows.slice(0, limit) : rows;
  const dtos = await enrichComments(page, currentUserId);

  const comments = dtos.map((dto, i) => ({ ...dto, shout: buildShoutSummary(page[i].shout) }));
  const nextCursor = hasMore ? utcTimestamp(page[page.length - 1].created_at) : null;

  res.json({ comments, hasMore, nextCursor });
}));

/* edit comment content (author only, within 1 minute of creation) */
router.put("/comments/:id", requireAuth, asyncHandler(async (req, res) => {
  const commentId = req.params.id;
  const userId = req.session.user.id;

  const comment = await prisma.comment.findFirst({
    where: { id: commentId, is_deleted: 0 },
    select: { ...QUOTED_COMMENT_SELECT, user_id: true, shout_id: true, created_at: true },
  });
  if (!comment) return res.status(404).json({ error: "Комментарий не найден" });
  if (comment.user_id !== userId) return res.status(403).json({ error: "Можно редактировать только свои комментарии" });

  const ageMs = Date.now() - new Date(comment.created_at).getTime();
  if (ageMs > EDIT_WINDOW_MS) return res.status(403).json({ error: "Время редактирования истекло" });

  const parsed = editCommentSchema.safeParse(req.body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    if (issue?.code === "custom" || issue?.code === "too_big") return res.status(400).json({ error: `Максимум ${COMMENT_MAX_LENGTH} символов` });
    return res.status(400).json({ error: "Текст не может быть пустым" });
  }

  const { content } = parsed.data;
  await prisma.comment.update({ where: { id: commentId }, data: { content } });

  console.log(`[Comments] Edited comment ${commentId} by ${userId}`);
  // `quote` is this comment as its replies quote it, so their reply lines can follow the edit.
  broadcast("edit_comment", {
    shoutId: comment.shout_id,
    commentId,
    content,
    quote: buildCommentQuote({ ...comment, content }),
  });
  res.json({ ok: true });
}));

/* delete comment (soft-delete, author only) */
router.delete("/comments/:id", requireAuth, asyncHandler(async (req, res) => {
  const commentId = req.params.id;
  const userId = req.session.user.id;

  const comment = await prisma.comment.findFirst({
    where: { id: commentId, is_deleted: 0 },
    select: { id: true, user_id: true, shout_id: true },
  });
  if (!comment) return res.status(404).json({ error: "Комментарий не найден" });
  if (comment.user_id !== userId) return res.status(403).json({ error: "Можно удалять только свои комментарии" });

  await prisma.comment.update({ where: { id: commentId }, data: { is_deleted: 1 } });

  console.log(`[Comments] Soft-deleted comment ${commentId} by ${userId}`);
  broadcast("delete_comment", { shoutId: comment.shout_id, commentId, userId });
  res.json({ ok: true });
}));

export default router;
