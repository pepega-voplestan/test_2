import { describe, it, expect, beforeEach, afterAll, vi } from "vitest";
import supertest from "supertest";
import { request, getApp, authenticatedAgent, cleanDb, disconnectDb, getTestPrisma } from "../helpers.js";
import { createUser, createShout, createComment, createMedia } from "../fixtures/index.js";

describe("Comments routes", () => {
  beforeEach(async () => {
    await cleanDb();
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await cleanDb();
    await disconnectDb();
  });

  // ── POST /api/v1/shouts/:id/replies ──────────────────────────────────────

  describe("POST /api/v1/shouts/:id/replies", () => {
    it("returns 401 when not authenticated", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });

      const res = await (await request())
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Hello" });
      expect(res.status).toBe(401);
    });

    it("returns 403 when the user is banned", async () => {
      // Create user as non-banned so they can log in, then ban them
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });

      const banned = await createUser({ username: "baduser", email: "bad@test.local" });
      const agent = await authenticatedAgent(banned);

      // Ban after login (banned users can't log in, so ban after acquiring session)
      const prisma = getTestPrisma();
      await prisma.user.update({ where: { id: banned.id }, data: { is_banned: 1 } });

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Spam" });
      expect(res.status).toBe(403);
      expect(res.body.error).toMatch(/забанены/i);
    });

    it("returns 404 when the shout does not exist", async () => {
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post("/api/v1/shouts/nonexistent-id/replies")
        .send({ content: "Hello" });
      expect(res.status).toBe(404);
    });

    it("returns 400 when body has no content and no media", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "" });
      expect(res.status).toBe(400);
    });

    it("returns 200 with comment DTO on success", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Great post!" });

      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);
      expect(typeof res.body.id).toBe("string");

      // Comment should exist in DB
      const prisma = getTestPrisma();
      const comment = await prisma.comment.findUnique({ where: { id: res.body.id } });
      expect(comment).not.toBeNull();
      expect(comment.content).toBe("Great post!");
      expect(comment.user_id).toBe(commenter.id);
      expect(comment.shout_id).toBe(shout.id);
      expect(comment.is_deleted).toBe(0);
    });

    // Feature 008 (FR-013) — same guard as the shout create route.
    it("rejects a reply whose attachment was reclaimed, creating no comment", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const media = await createMedia({
        userId: commenter.id,
        mediaMeta: JSON.stringify({ w: 320, h: 240, reclaimed: { files: true, at: "2026-08-01T00:00:00.000Z" } }),
      });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "With a reclaimed image", mediaId: media.id });

      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Файл больше недоступен. Загрузите его заново");
      expect(await getTestPrisma().comment.count()).toBe(0);
    });

    it("allows a media-restricted user to attach an existing image mediaId (reuse of already-stored media, not a new upload)", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local", is_media_allowed: false });
      const media = await createMedia({ userId: commenter.id });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "With image", mediaId: media.id });
      expect(res.status).toBe(200);

      const prisma = getTestPrisma();
      const row = await prisma.commentMedia.findFirst({ where: { comment_id: res.body.id, position: 0 } });
      expect(row.media_id).toBe(media.id);
    });

    it("allows a media-restricted user to attach a giphy-referenced mediaId (not physically stored on our server)", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local", is_media_allowed: false });
      const media = await createMedia({ userId: commenter.id, mediaType: "giphy", mediaUrl: "abc123", mediaMeta: JSON.stringify({ url: "https://media.giphy.com/media/abc123/giphy.gif", still: "https://media.giphy.com/media/abc123/giphy_s.gif", width: 200, height: 150 }) });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "With gif", mediaId: media.id });
      expect(res.status).toBe(200);

      const prisma = getTestPrisma();
      const row = await prisma.commentMedia.findFirst({ where: { comment_id: res.body.id, position: 0 } });
      expect(row.media_id).toBe(media.id);
    });

    it("allows a media-restricted user to submit youtubeUrl (not physically stored on our server)", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local", is_media_allowed: false });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Check this out", youtubeUrl: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
      expect(res.status).toBe(200);

      const prisma = getTestPrisma();
      const row = await prisma.commentMedia.findFirst({ where: { comment_id: res.body.id, position: 0 } });
      expect(row).toBeTruthy();
      const media = await prisma.media.findUnique({ where: { id: row.media_id } });
      expect(media.media_type).toBe("youtube");
    });

    it("allows a text-only reply from a media-restricted user", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local", is_media_allowed: false });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Just text, no media" });
      expect(res.status).toBe(200);

      const prisma = getTestPrisma();
      const comment = await prisma.comment.findUnique({ where: { id: res.body.id } });
      expect(comment.content).toBe("Just text, no media");
      const row = await prisma.commentMedia.findFirst({ where: { comment_id: res.body.id } });
      expect(row).toBeNull();
    });

    it("still auto-converts a YouTube link in content for a media-restricted user", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local", is_media_allowed: false });
      const agent = await authenticatedAgent(commenter);

      const res = await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "https://www.youtube.com/watch?v=dQw4w9WgXcQ" });
      expect(res.status).toBe(200);

      const prisma = getTestPrisma();
      const row = await prisma.commentMedia.findFirst({ where: { comment_id: res.body.id, position: 0 } });
      expect(row).toBeTruthy();
      const media = await prisma.media.findUnique({ where: { id: row.media_id } });
      expect(media.media_type).toBe("youtube");
    });

    it("creates a reply notification for the shout author when commenter is different", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Nice!" })
        .expect(200);

      const prisma = getTestPrisma();
      const notification = await prisma.notification.findFirst({
        where: { user_id: author.id, type: "reply" },
      });
      expect(notification).not.toBeNull();
      expect(notification.actor_id).toBe(commenter.id);
      expect(notification.shout_id).toBe(shout.id);
    });

    it("does NOT create a reply notification when the commenter is the shout author", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const agent = await authenticatedAgent(author);

      await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Replying to myself" })
        .expect(200);

      const prisma = getTestPrisma();
      const notification = await prisma.notification.findFirst({
        where: { user_id: author.id, type: "reply" },
      });
      expect(notification).toBeNull();
    });

    it("creates a mention notification for @mentioned users", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const mentioned = await createUser({ username: "mentioned", email: "m@test.local" });
      const agent = await authenticatedAgent(commenter);

      // Use the @[name:id] mention syntax
      await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: `Hey @[mentioned:${mentioned.id}] check this out` })
        .expect(200);

      const prisma = getTestPrisma();
      const notification = await prisma.notification.findFirst({
        where: { user_id: mentioned.id, type: "mention" },
      });
      expect(notification).not.toBeNull();
      expect(notification.actor_id).toBe(commenter.id);
      expect(notification.shout_id).toBe(shout.id);
    });

    it("does NOT send a mention notification to the actor (self-mention excluded)", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      // Commenter mentions themselves
      await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: `Mentioning myself @[commenter:${commenter.id}]` })
        .expect(200);

      const prisma = getTestPrisma();
      const selfNotif = await prisma.notification.findFirst({
        where: { user_id: commenter.id, type: "mention" },
      });
      expect(selfNotif).toBeNull();
    });

    it("does NOT create a reply notification for the author of a deleted shout", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id, is_deleted: 1 });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const agent = await authenticatedAgent(commenter);

      await agent
        .post(`/api/v1/shouts/${shout.id}/replies`)
        .send({ content: "Comment on deleted shout" })
        .expect(200);

      const prisma = getTestPrisma();
      const notification = await prisma.notification.findFirst({
        where: { user_id: author.id, type: "reply" },
      });
      expect(notification).toBeNull();
    });
  });

  // ── DELETE /api/v1/comments/:id ───────────────────────────────────────────

  describe("DELETE /api/v1/comments/:id", () => {
    it("returns 401 when not authenticated", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const shout = await createShout({ userId: author.id });
      const comment = await createComment({ shoutId: shout.id, userId: author.id });

      const res = await (await request()).delete(`/api/v1/comments/${comment.id}`);
      expect(res.status).toBe(401);
    });

    it("returns 404 when comment does not exist", async () => {
      const user = await createUser({ username: "user", email: "user@test.local" });
      const agent = await authenticatedAgent(user);

      const res = await agent.delete("/api/v1/comments/nonexistent-id");
      expect(res.status).toBe(404);
    });

    it("returns 404 when comment is already soft-deleted", async () => {
      const user = await createUser({ username: "user", email: "user@test.local" });
      const shout = await createShout({ userId: user.id });
      const comment = await createComment({ shoutId: shout.id, userId: user.id, is_deleted: 1 });
      const agent = await authenticatedAgent(user);

      const res = await agent.delete(`/api/v1/comments/${comment.id}`);
      expect(res.status).toBe(404);
    });

    it("returns 403 when trying to delete another user's comment", async () => {
      const author = await createUser({ username: "author", email: "author@test.local" });
      const other = await createUser({ username: "other", email: "other@test.local" });
      const shout = await createShout({ userId: author.id });
      const comment = await createComment({ shoutId: shout.id, userId: author.id });
      const agent = await authenticatedAgent(other);

      const res = await agent.delete(`/api/v1/comments/${comment.id}`);
      expect(res.status).toBe(403);
    });

    it("returns 200 and soft-deletes the comment", async () => {
      const user = await createUser({ username: "user", email: "user@test.local" });
      const shout = await createShout({ userId: user.id });
      const comment = await createComment({ shoutId: shout.id, userId: user.id });
      const agent = await authenticatedAgent(user);

      const res = await agent.delete(`/api/v1/comments/${comment.id}`);
      expect(res.status).toBe(200);
      expect(res.body.ok).toBe(true);

      const prisma = getTestPrisma();
      const deleted = await prisma.comment.findUnique({ where: { id: comment.id } });
      expect(deleted.is_deleted).toBe(1);
    });
  });

  // ── Multi-media galleries (feature 006, Stage 1) ───────────────────────────
  // FR-031: comments must behave identically to shouts. These mirror the
  // gallery rules asserted in shouts.test.js.

  describe("POST /api/v1/shouts/:id/replies — galleries", () => {
    async function makeImages(userId, n) {
      const ids = [];
      for (let i = 0; i < n; i++) {
        const m = await createMedia({ userId, mediaUrl: `uploads/test/c-img${i}.webp` });
        ids.push(m.id);
      }
      return ids;
    }

    async function setup() {
      const user = await createUser({ username: "alice", email: "alice@test.local" });
      const shout = await createShout({ userId: user.id });
      const agent = await authenticatedAgent(user);
      return { user, shout, agent };
    }

    it("accepts a gallery of 5 images on a comment", async () => {
      const { user, shout, agent } = await setup();
      const ids = await makeImages(user.id, 5);

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({
        content: "five",
        mediaIds: ids,
      });
      expect(res.status).toBe(200);

      const rows = await getTestPrisma().commentMedia.findMany({
        where: { comment_id: res.body.id },
        orderBy: { position: "asc" },
      });
      expect(rows.map((r) => r.media_id)).toEqual(ids);
    });

    it("rejects 6 images on a comment (R2)", async () => {
      const { user, shout, agent } = await setup();
      const ids = await makeImages(user.id, 6);

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({
        content: "six",
        mediaIds: ids,
      });
      expect(res.status).toBe(400);
      expect(res.body.error).toBe("Можно прикрепить не более 5 файлов");
      expect(await getTestPrisma().commentMedia.count()).toBe(0);
    });

    it("rejects duplicates and unknown ids on a comment (R4, R6)", async () => {
      const { user, shout, agent } = await setup();
      const [a] = await makeImages(user.id, 1);

      const dup = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "dup", mediaIds: [a, a],
      });
      expect(dup.status).toBe(400);

      const ghost = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "ghost",
        mediaIds: [a, "11111111-2222-3333-4444-555555555555"],
      });
      expect(ghost.status).toBe(400);
    });

    // 2026-07-31 revision (research D19): a Giphy-picker GIF (media_type
    // "giphy") was always rejected server-side. An uploaded animated GIF file
    // is stored as media_type "image" with its animated-ness only in
    // media_meta, so it slipped past that same check until this fix — proving
    // FR-031 parity with the equivalent shouts.test.js assertion.
    it("rejects an uploaded animated GIF file in a comment gallery, closing the media_meta gap (R5)", async () => {
      const { user, shout, agent } = await setup();
      const [img] = await makeImages(user.id, 1);
      const uploadedGif = await createMedia({
        userId: user.id,
        mediaType: "image",
        mediaUrl: "uploads/test/c-animated.webp",
        mediaMeta: JSON.stringify({ w: 320, h: 240, size: 2048, mime: "image/gif", animated: true }),
      });

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({
        content: "gif", mediaIds: [img, uploadedGif.id],
      });
      expect(res.status).toBe(400);
      expect(await getTestPrisma().commentMedia.count()).toBe(0);
    });

    it("still rejects a Giphy-picker GIF (media_type \"giphy\") in a comment gallery (R5)", async () => {
      const { user, shout, agent } = await setup();
      const [img] = await makeImages(user.id, 1);
      const giphyGif = await createMedia({ userId: user.id, mediaType: "giphy", mediaUrl: "https://giphy.com/c-test.gif" });

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({
        content: "gif", mediaIds: [img, giphyGif.id],
      });
      expect(res.status).toBe(400);
    });

    it("returns gallery in the create response when 2+ items (G1)", async () => {
      const { user, shout, agent } = await setup();
      const ids = await makeImages(user.id, 2);

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "two", mediaIds: ids,
      });
      expect(res.body.gallery).toHaveLength(2);
      expect(res.body.gallery[0]).toEqual(res.body.media);
    });

    it("omits gallery for a single item (FR-016)", async () => {
      const { user, shout, agent } = await setup();
      const [only] = await makeImages(user.id, 1);

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "one", mediaId: only,
      });
      expect(res.body.gallery).toBeUndefined();
      expect(res.body.media).toBeDefined();
    });

    it("does not accept mediaIds on comment edit (FR-029)", async () => {
      const { user, shout, agent } = await setup();
      const ids = await makeImages(user.id, 2);
      const created = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "orig", mediaIds: ids,
      });
      const commentId = created.body.id;

      const extra = await createMedia({ userId: user.id, mediaUrl: "uploads/test/c-extra.webp" });
      await agent.put(`/api/v1/comments/${commentId}`).send({ content: "edited", mediaIds: [extra.id] });

      const rows = await getTestPrisma().commentMedia.findMany({ where: { comment_id: commentId } });
      expect(rows).toHaveLength(2);
    });
  });

  // ── SSE payloads consumed by the comments feed ───────────────────────────

  describe("comment broadcasts", () => {
    async function setup() {
      const { broadcast } = await import("../../src/sse.js");
      const author = await createUser({ username: "author", email: "author@test.local" });
      const commenter = await createUser({ username: "commenter", email: "c@test.local" });
      const shout = await createShout({ userId: author.id, content: "вопль с тегом" });
      await getTestPrisma().shout.update({ where: { id: shout.id }, data: { visibility_tag: "politics" } });
      const agent = await authenticatedAgent(commenter);
      return { broadcast, author, commenter, shout, agent };
    }

    it("new_comment carries a summary of the parent shout", async () => {
      const { broadcast, author, shout, agent } = await setup();

      const res = await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "привет" });
      expect(res.status).toBe(200);

      expect(broadcast).toHaveBeenCalledWith("new_comment", expect.objectContaining({
        commentId: res.body.id,
        shout: {
          id: shout.id,
          userId: author.id,
          content: "вопль с тегом",
          isDeleted: false,
          visibilityTag: "politics",
          hasMedia: false,
        },
      }));
    });

    it("new_comment marks a soft-deleted parent shout and withholds its content", async () => {
      const { broadcast, shout, agent } = await setup();
      await getTestPrisma().shout.update({ where: { id: shout.id }, data: { is_deleted: 1 } });

      await agent.post(`/api/v1/shouts/${shout.id}/replies`).send({ content: "вдогонку" }).expect(200);

      expect(broadcast).toHaveBeenCalledWith("new_comment", expect.objectContaining({
        shout: expect.objectContaining({ isDeleted: true, content: "", hasMedia: false }),
      }));
    });

    it("edit_comment carries the comment's refreshed reply quote", async () => {
      const { broadcast, commenter, shout, agent } = await setup();
      const comment = await createComment({ shoutId: shout.id, userId: commenter.id, content: "было" });

      await agent.put(`/api/v1/comments/${comment.id}`).send({ content: "стало" }).expect(200);

      expect(broadcast).toHaveBeenCalledWith("edit_comment", {
        shoutId: shout.id,
        commentId: comment.id,
        content: "стало",
        quote: {
          text: "стало",
          mediaOnly: false,
          hasMedia: false,
          deleted: false,
          author: { id: commenter.id, name: "commenter" },
        },
      });
    });
  });

  // ── GET /api/v1/comments ─────────────────────────────────────────────────

  describe("GET /api/v1/comments", () => {
    const at = (minutes) => new Date(Date.UTC(2026, 10, 11, 12, minutes));

    async function setup() {
      const me = await createUser({ username: "me", email: "me@test.local" });
      const other = await createUser({ username: "other", email: "other@test.local" });
      const myShout = await createShout({ userId: me.id, content: "мой вопль" });
      const otherShout = await createShout({ userId: other.id, content: "чужой вопль" });

      const mineOnMine = await createComment({ shoutId: myShout.id, userId: me.id, created_at: at(1) });
      const otherOnMine = await createComment({ shoutId: myShout.id, userId: other.id, created_at: at(2) });
      const mineOnOther = await createComment({ shoutId: otherShout.id, userId: me.id, created_at: at(3) });
      const otherOnOther = await createComment({ shoutId: otherShout.id, userId: other.id, created_at: at(4) });

      return { me, other, myShout, otherShout, mineOnMine, otherOnMine, mineOnOther, otherOnOther };
    }

    const ids = (res) => res.body.comments.map((c) => c.id);

    it("lists all live comments newest first without auth", async () => {
      const s = await setup();
      await createComment({ shoutId: s.otherShout.id, userId: s.other.id, is_deleted: 1, created_at: at(5) });
      await createComment({ shoutId: s.otherShout.id, userId: s.other.id, is_deleted: 2, created_at: at(6) });

      const res = await (await request()).get("/api/v1/comments");
      expect(res.status).toBe(200);
      expect(ids(res)).toEqual([s.otherOnOther.id, s.mineOnOther.id, s.otherOnMine.id, s.mineOnMine.id]);
      expect(res.body.hasMore).toBe(false);
      expect(res.body.nextCursor).toBeNull();
    });

    it("attaches a summary of the parent shout", async () => {
      const s = await setup();
      const res = await (await request()).get("/api/v1/comments");
      const row = res.body.comments.find((c) => c.id === s.otherOnMine.id);
      expect(row.shout).toEqual({
        id: s.myShout.id,
        userId: s.me.id,
        content: "мой вопль",
        isDeleted: false,
        visibilityTag: "",
        hasMedia: false,
      });
      expect(row.user).toMatchObject({ id: s.other.id, name: "other" });
    });

    it("reports the parent shout's tag and whether it still has media", async () => {
      const s = await setup();
      const prisma = getTestPrisma();
      const live = await createMedia({ userId: s.me.id });
      const reclaimed = await createMedia({
        userId: s.other.id,
        mediaUrl: "uploads/test/gone.webp",
        mediaMeta: JSON.stringify({ w: 320, h: 240, reclaimed: { files: true, at: "2026-08-01T00:00:00.000Z" } }),
      });
      await prisma.shout.update({ where: { id: s.myShout.id }, data: { visibility_tag: "nsfw" } });
      await prisma.shoutMedia.create({ data: { shout_id: s.myShout.id, media_id: live.id, position: 0 } });
      await prisma.shoutMedia.create({ data: { shout_id: s.otherShout.id, media_id: reclaimed.id, position: 0 } });

      const res = await (await request()).get("/api/v1/comments");
      const onMine = res.body.comments.find((c) => c.id === s.otherOnMine.id);
      const onOther = res.body.comments.find((c) => c.id === s.otherOnOther.id);
      expect(onMine.shout).toMatchObject({ visibilityTag: "nsfw", hasMedia: true });
      expect(onOther.shout).toMatchObject({ visibilityTag: "", hasMedia: false });
    });

    it("omits comments on a soft-deleted shout", async () => {
      const s = await setup();
      await getTestPrisma().shout.update({ where: { id: s.otherShout.id }, data: { is_deleted: 1 } });

      const res = await (await request()).get("/api/v1/comments");
      expect(ids(res)).toEqual([s.otherOnMine.id, s.mineOnMine.id]);
    });

    it("marks a reply quote whose comment has both text and media", async () => {
      const s = await setup();
      const prisma = getTestPrisma();
      const media = await createMedia({ userId: s.other.id });
      await prisma.commentMedia.create({ data: { comment_id: s.otherOnOther.id, media_id: media.id, position: 0 } });
      const withMedia = await createComment({ shoutId: s.otherShout.id, userId: s.me.id, created_at: at(5) });
      const withoutMedia = await createComment({ shoutId: s.otherShout.id, userId: s.me.id, created_at: at(6) });
      await prisma.comment.update({ where: { id: withMedia.id }, data: { reply_to: s.otherOnOther.id } });
      await prisma.comment.update({ where: { id: withoutMedia.id }, data: { reply_to: s.mineOnOther.id } });

      const res = await (await request()).get("/api/v1/comments");
      const quoteOf = (id) => res.body.comments.find((c) => c.id === id).quote;
      expect(quoteOf(withMedia.id)).toMatchObject({ hasMedia: true, mediaOnly: false, deleted: false });
      expect(quoteOf(withoutMedia.id)).toMatchObject({ hasMedia: false, deleted: false });
    });

    it("accepts the comments-feed page size of 100", async () => {
      await setup();
      const res = await (await request()).get("/api/v1/comments?limit=100");
      expect(res.status).toBe(200);
      expect(ids(res)).toHaveLength(4);
    });

    it("sort=old returns oldest first", async () => {
      const s = await setup();
      const res = await (await request()).get("/api/v1/comments?sort=old");
      expect(ids(res)).toEqual([s.mineOnMine.id, s.otherOnMine.id, s.mineOnOther.id, s.otherOnOther.id]);
    });

    it("paginates with cursor in both directions", async () => {
      const s = await setup();
      const client = await request();

      const first = await client.get("/api/v1/comments?limit=3");
      expect(ids(first)).toEqual([s.otherOnOther.id, s.mineOnOther.id, s.otherOnMine.id]);
      expect(first.body.hasMore).toBe(true);
      const second = await client.get(`/api/v1/comments?limit=3&cursor=${first.body.nextCursor}`);
      expect(ids(second)).toEqual([s.mineOnMine.id]);
      expect(second.body.hasMore).toBe(false);

      const oldFirst = await client.get("/api/v1/comments?sort=old&limit=3");
      const oldSecond = await client.get(`/api/v1/comments?sort=old&limit=3&cursor=${oldFirst.body.nextCursor}`);
      expect(ids(oldSecond)).toEqual([s.otherOnOther.id]);
    });

    it("excludeMine drops the current user's comments", async () => {
      const s = await setup();
      const agent = await authenticatedAgent(s.me);
      const res = await agent.get("/api/v1/comments?excludeMine=true");
      expect(ids(res)).toEqual([s.otherOnOther.id, s.otherOnMine.id]);
    });

    it("excludeMyShouts drops comments on the current user's shouts", async () => {
      const s = await setup();
      const agent = await authenticatedAgent(s.me);
      const res = await agent.get("/api/v1/comments?excludeMyShouts=true");
      expect(ids(res)).toEqual([s.otherOnOther.id, s.mineOnOther.id]);
    });

    it("both flags leave only others' comments on others' shouts", async () => {
      const s = await setup();
      const agent = await authenticatedAgent(s.me);
      const res = await agent.get("/api/v1/comments?excludeMine=true&excludeMyShouts=true");
      expect(ids(res)).toEqual([s.otherOnOther.id]);
    });

    it("treats excludeMine=false as off", async () => {
      const s = await setup();
      const agent = await authenticatedAgent(s.me);
      const res = await agent.get("/api/v1/comments?excludeMine=false");
      expect(res.body.comments).toHaveLength(4);
    });

    it("returns 401 for exclusion flags without a session", async () => {
      await setup();
      const client = await request();
      expect((await client.get("/api/v1/comments?excludeMine=true")).status).toBe(401);
      expect((await client.get("/api/v1/comments?excludeMyShouts=true")).status).toBe(401);
    });

    it("returns 400 for invalid query params", async () => {
      const client = await request();
      expect((await client.get("/api/v1/comments?sort=popular")).status).toBe(400);
      expect((await client.get("/api/v1/comments?limit=101")).status).toBe(400);
      expect((await client.get("/api/v1/comments?cursor=yesterday")).status).toBe(400);
      expect((await client.get("/api/v1/comments?excludeMine=1")).status).toBe(400);
    });
  });
});
