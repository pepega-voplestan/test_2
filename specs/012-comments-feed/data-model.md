# Data Model: Live Comments Feed Sidebar

**Feature**: `012-comments-feed` | **Date**: 2026-11-04 | **Revised**: 2026-12-07

No new database tables. One new index, `comments(created_at)` (`idx_comments_created`), for the global newest-first listing. One new API shape (`ShoutSummary`) and one new field (`CommentQuote.hasMedia`).

## ShoutSummary (API)

Parent-shout context sent with every comment by `GET /api/v1/comments` (`comment.shout`) and by the `new_comment` event (`data.shout`). Built by `buildShoutSummary` in `api/src/helpers/feed.js`.

| Field | Type | Notes |
|-------|------|-------|
| `id` | string (uuid) | Shout id |
| `userId` | string | Shout author — the client uses it to drop comments on the viewer's own shouts |
| `content` | string | Raw markup; `""` for a soft-deleted shout |
| `isDeleted` | boolean | Always `false` in the listing (deleted shouts are not listed); can be `true` in `new_comment` |
| `visibilityTag` | `""` \| `spoiler` \| `nsfw` \| `politics` | Drives the row blur |
| `hasMedia` | boolean | At least one attachment whose files were not reclaimed; `false` for a deleted shout |

## CommentQuote (API, extended)

Existing reply-quote DTO (`text`, `mediaOnly`, `deleted`, `author`), built by `buildCommentQuote` in `api/src/helpers/common.js`. New field `hasMedia`: the quoted comment has an attachment, with or without text. Also sent as `quote` in the `edit_comment` event, describing the edited comment as its replies quote it.

## CommentFeedItem (client)

| Field | Type | Notes |
|-------|------|-------|
| `id` | string (uuid) | Comment id |
| `shoutId` | string (uuid) | Parent shout |
| `userId` | string | Author id (for ignore checks) |
| `name` | string | Author display name |
| `avatar` | string | Author avatar URL |
| `content` | string | Raw markup (`||spoilers||`, `@[name:id]`) |
| `timestamp` | string (ISO) | Sort key (newest first) |
| `hasMedia` | boolean | Comment has `media` and/or non-empty `gallery` |
| `shoutTag` | `""` \| `spoiler` \| `nsfw` \| `politics` | From `ShoutSummary.visibilityTag` |
| `shoutPreview` | string | One-line quote text keeping spoiler/mention tokens |
| `shoutHasMedia` | boolean | From `ShoutSummary.hasMedia` |
| `replyToId` | string \| null | Parent comment id when this is a reply |
| `quote` | CommentQuote \| null | Reply line DTO (present only with `replyToId`) |

**Invariants**

- Buffer holds at most 100 items, sorted newest-first (`timestamp` desc, then `id` desc).
- The buffer never contains the viewer's own comments, comments on the viewer's shouts, or comments on soft-deleted shouts.
- Soft-deleted comments never enter via hydrate; removal from the buffer happens only on `delete_comment`, `delete_shout` and `remove_shout`.
- `hasMedia` / `shoutHasMedia` are shown as an icon only — the client never needs a media URL.
- There is no per-shout cache: shout data lives on each item and is updated in place by `edit_shout`.

## UI state

| Field | Where | Type | Notes |
|-------|-------|------|-------|
| open preference | context + `localStorage` (`commentFeedPanelOpen`) | boolean | Desktop only; survives refresh and sign-out. `panelOpen` = preference AND signed in |
| `unseenWhileClosed` | context | number | Cleared when panel opens |
| `stickToTop` | context | boolean | Auto-follow newest while true |
| `revealedIgnoredIds` | context | Set\<commentId\> | Soft-hide reveals for current session |
| tag-blur reveals | panel | Set\<commentId\> | Rows whose tag blur the user removed |

## Relationships

```text
Shout (API) 1──* Comment (API) ── carries ──> ShoutSummary
                │
                ▼
         CommentFeedItem (derived from Comment + ShoutSummary)
```
