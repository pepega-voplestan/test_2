import { prisma } from "../db.js";
import { buildMedia, buildGallery, isMediaReclaimed } from "./media.js";
import { utcTimestamp, QUOTED_COMMENT_SELECT, buildCommentQuote } from "./common.js";


/** Prisma select for a shout row passed to buildShoutSummary. */
export const SHOUT_SUMMARY_SELECT = {
  id: true,
  user_id: true,
  content: true,
  is_deleted: true,
  visibility_tag: true,
  galleryItems: { select: { media: { select: { media_meta: true } } } },
};

/* Parent-shout context sent alongside a comment (flat listing, new_comment event):
 * enough to quote the shout and to filter or blur by its author and tag. */
export function buildShoutSummary(row) {
  const isDeleted = !!row.is_deleted;
  return {
    id: row.id,
    userId: row.user_id,
    content: isDeleted ? "" : row.content,
    isDeleted,
    visibilityTag: row.visibility_tag || "",
    // Reclaimed media is not shown anywhere, so it must not be advertised here either.
    hasMedia: !isDeleted && row.galleryItems.some((item) => !isMediaReclaimed(item.media.media_meta)),
  };
}

/* Comment rows (with `user` included) → comment DTOs, in input order.
 * Shared by the shout feed and the flat comments listing so both emit the same DTO. */
export async function enrichComments(comments, currentUserId) {
  const commentIds = comments.map((c) => c.id);

  // Comment like counts
  const commentLikesCount = new Map();
  if (commentIds.length) {
    const rows = await prisma.commentLike.groupBy({
      by: ["comment_id"],
      where: { comment_id: { in: commentIds } },
      _count: { comment_id: true },
    });
    for (const r of rows) commentLikesCount.set(r.comment_id, r._count.comment_id);
  }

  // Comments liked by current user
  const commentLikedSet = new Set();
  if (currentUserId && commentIds.length) {
    const rows = await prisma.commentLike.findMany({
      where: { user_id: currentUserId, comment_id: { in: commentIds } },
      select: { comment_id: true },
    });
    for (const r of rows) commentLikedSet.add(r.comment_id);
  }

  // Batch-fetch quoted comments (any is_deleted value — we show tombstone for deleted ones)
  const replyToIds = [...new Set(comments.map(c => c.reply_to).filter(Boolean))];
  const quotedComments = replyToIds.length
    ? await prisma.comment.findMany({
        where: { id: { in: replyToIds } },
        select: QUOTED_COMMENT_SELECT,
      })
    : [];
  const quoteMap = new Map();
  for (const qc of quotedComments) quoteMap.set(qc.id, buildCommentQuote(qc));

  const galleryByComment = new Map();
  if (commentIds.length) {
    const rows = await prisma.commentMedia.findMany({
      where: { comment_id: { in: commentIds } },
      include: { media: true },
      orderBy: { position: "asc" },
    });
    for (const r of rows) {
      if (!galleryByComment.has(r.comment_id)) galleryByComment.set(r.comment_id, []);
      galleryByComment.get(r.comment_id).push(r);
    }
  }

  return comments.map((row) => {
    const items = galleryByComment.get(row.id);
    const media = buildMedia(items?.[0]?.media);
    // Omitted entirely for 0/1 items, so single-media payloads stay byte-identical.
    const gallery = buildGallery(items);
    return {
      id: row.id,
      shoutId: row.shout_id,
      user: {
        id: row.user_id,
        name: row.user.username,
        avatar: row.user.avatar,
        isBanned: !!row.user.is_banned,
      },
      content: row.content,
      timestamp: utcTimestamp(row.created_at),
      likes: commentLikesCount.get(row.id) || 0,
      likedBy: currentUserId && commentLikedSet.has(row.id) ? [currentUserId] : [],
      replyToId: row.reply_to ?? null,
      quote: row.reply_to ? (quoteMap.get(row.reply_to) ?? null) : null,
      ...(media ? { media } : {}),
      ...(gallery ? { gallery } : {}),
    };
  });
}

export async function enrichFeed(topShouts, currentUserId) {
  const topIds = topShouts.map((s) => s.id);

  const comments = topIds.length
    ? await prisma.comment.findMany({
        where: { shout_id: { in: topIds }, is_deleted: 0 },
        include: {
          user: { select: { username: true, avatar: true, is_banned: true } },
        },
        orderBy: { created_at: "asc" },
      })
    : [];

  const commentsByShout = new Map();
  for (const c of await enrichComments(comments, currentUserId)) {
    if (!commentsByShout.has(c.shoutId)) commentsByShout.set(c.shoutId, []);
    commentsByShout.get(c.shoutId).push(c);
  }

  // Shout like counts
  const shoutLikesCount = new Map();
  if (topIds.length) {
    const rows = await prisma.shoutLike.groupBy({
      by: ["shout_id"],
      where: { shout_id: { in: topIds } },
      _count: { shout_id: true },
    });
    for (const r of rows) shoutLikesCount.set(r.shout_id, r._count.shout_id);
  }

  // Shouts liked by current user
  const shoutLikedSet = new Set();
  if (currentUserId && topIds.length) {
    const rows = await prisma.shoutLike.findMany({
      where: { user_id: currentUserId, shout_id: { in: topIds } },
      select: { shout_id: true },
    });
    for (const r of rows) shoutLikedSet.add(r.shout_id);
  }

  // Fetch polls for these shouts
  const polls = topIds.length
    ? await prisma.poll.findMany({
        where: { shout_id: { in: topIds } },
        include: { options: { orderBy: { position: "asc" } } },
      })
    : [];

  const pollsByShout = new Map();
  for (const p of polls) pollsByShout.set(p.shout_id, p);

  // Fetch current user's poll votes
  const userPollVotes = new Map(); // pollId → Set<optionId>
  if (currentUserId && polls.length) {
    const pollIds = polls.map(p => p.id);
    const votes = await prisma.pollVote.findMany({
      where: { user_id: currentUserId, option: { poll_id: { in: pollIds } } },
      select: { option_id: true, option: { select: { poll_id: true } } },
    });
    for (const v of votes) {
      if (!userPollVotes.has(v.option.poll_id)) userPollVotes.set(v.option.poll_id, new Set());
      userPollVotes.get(v.option.poll_id).add(v.option_id);
    }
  }

  // Count unique voters per poll
  const pollVoterCounts = new Map(); // pollId → number
  if (polls.length) {
    const pollIds = polls.map(p => p.id);
    for (const pid of pollIds) {
      const count = await prisma.pollVote.findMany({
        where: { option: { poll_id: pid } },
        select: { user_id: true },
      });
      const uniqueUsers = new Set(count.map(v => v.user_id));
      pollVoterCounts.set(pid, uniqueUsers.size);
    }
  }

  // Batch-load galleries for the whole page (feature 006). One query per parent
  // type regardless of page size — never per-shout, which would be an N+1.
  const galleryByShout = new Map();
  if (topIds.length) {
    const rows = await prisma.shoutMedia.findMany({
      where: { shout_id: { in: topIds } },
      include: { media: true },
      orderBy: { position: "asc" },
    });
    for (const r of rows) {
      if (!galleryByShout.has(r.shout_id)) galleryByShout.set(r.shout_id, []);
      galleryByShout.get(r.shout_id).push(r);
    }
  }

  function mapShout(row, children) {
    const isDeleted = !!row.is_deleted;
    const items = galleryByShout.get(row.id);
    const media = isDeleted ? undefined : buildMedia(items?.[0]?.media);
    // Suppressed for soft-deleted shouts alongside `media` (contract G6).
    const gallery = isDeleted ? undefined : buildGallery(items);
    const poll = pollsByShout.get(row.id);
    const pollDto = poll && !isDeleted
      ? {
          id: poll.id,
          multi: !!poll.multi,
          options: poll.options.map(o => ({ id: o.id, text: o.text, votes: o.votes })),
          userVotes: [...(userPollVotes.get(poll.id) || [])],
          totalVoters: pollVoterCounts.get(poll.id) || 0,
        }
      : undefined;
    return {
      id: row.id,
      user: isDeleted
        ? null
        : {
            id: row.user_id,
            name: row.user.username,
            avatar: row.user.avatar,
            isBanned: !!row.user.is_banned,
          },
      content: isDeleted ? "" : row.content,
      timestamp: utcTimestamp(row.created_at),
      likes: shoutLikesCount.get(row.id) || 0,
      likedBy: currentUserId && shoutLikedSet.has(row.id) ? [currentUserId] : [],
      ...(media ? { media } : {}),
      ...(gallery ? { gallery } : {}),
      ...(pollDto ? { poll: pollDto } : {}),
      comments: children,
      visibilityTag: row.visibility_tag || "",
      isDeleted,
      isPinned: !!row.is_pinned,
    };
  }

  return topShouts.map((t) => mapShout(t, commentsByShout.get(t.id) || []));
}
