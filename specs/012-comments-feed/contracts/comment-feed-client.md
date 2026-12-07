# Contract: Comment Feed Client Behavior

**Feature**: `012-comments-feed` | **Date**: 2026-11-04 | **Revised**: 2026-12-07

## Hydrate

```
GET /api/v1/comments?limit=100&excludeMine=true&excludeMyShouts=true
Credentials: include
```

**Endpoint**

| Param | Values | Notes |
|-------|--------|-------|
| `sort` | `new` (default) \| `old` | Order by `created_at` |
| `limit` | 1–100, default 40 | Page size |
| `cursor` | ISO timestamp | `created_at` of the last item of the previous page |
| `excludeMine` | `true` \| `false` | Drop the session user's own comments; 401 without a session |
| `excludeMyShouts` | `true` \| `false` | Drop comments on the session user's shouts; 401 without a session |

Only live comments (`is_deleted=0`) on live shouts are listed. Response: `{ comments, hasMore, nextCursor }`; each comment is the feed comment DTO plus `shout: ShoutSummary` (see data-model). Invalid params → 400.

**Response usage**

1. Map each comment + its `shout` into a `CommentFeedItem`.
2. **Upsert-only merge** into the current buffer: listed ids replace their rows; rows missing from the response stay (SSE may have added them during the fetch).
3. Re-sort newest-first; slice to 100.
4. Discard the response if the signed-in user changed while it was in flight.
5. Throttle: skip if the last successful hydrate was &lt; 60s ago unless `force: true` (sign-in). Also attempted on opening the panel, tab becoming visible, and `online`.

## SSE handlers

| Event | Payload used | Action |
|-------|--------------|--------|
| `new_comment` | `comment`, `shout` | Ignore if `shout` is missing, `shout.isDeleted`, `shout.userId` is the viewer, or the comment author is the viewer. Otherwise, if the id is not in the buffer, prepend; bump unseen if the panel is closed; cap 100 |
| `edit_comment` | `commentId`, `content`, `quote` | Replace `content` of that row; replace `quote` of rows whose `replyToId` is that comment |
| `delete_comment` | `commentId` | Remove that row; rows whose `replyToId` is that comment get a deleted quote |
| `edit_shout` | `shoutId`, `content` | Update the shout quote of that shout's rows |
| `delete_shout`, `remove_shout` | `shoutId` | Remove all rows of that shout |

## Tag blur

| Shout tag | Row blurred when |
|-----------|------------------|
| `spoiler` | always |
| `nsfw` | `prefs.showNsfw` is false |
| `politics` | `prefs.showPolitics` is false |

Blurred: shout quote text, reply quote text, comment text, media icons. Never blurred: avatar, nickname, time, `@mentions`. First click or Enter/Space on a blurred clickable area reveals the row and does nothing else; profile and mention links act directly. Reveal is per comment id, in memory.

## UI strings (Russian)

| Key | Text |
|-----|------|
| Toggle show | Показать ленту комментов |
| Toggle hide | Скрыть ленту комментов |
| Panel aria | Лента комментов |
| Empty | Пока нет комментов — ждём обновления… |
| Jump | К новым ↑ |
| Soft-hide | Контент от этого пользователя скрыт |
| Media icon label | Медиа |
| Blurred area / soft-hide hover | Нажмите, чтобы показать |
| Shout quote hover | Перейти к воплю |
| Comment body / reply line hover | Перейти к комментарию |
| Profile link hover | Открыть профиль |
| Deleted parent comment | Комментарий удалён |
| Ignored parent author | Ответ на комментарий игнорируемого пользователя |
| Spoiler titles | Нажмите, чтобы раскрыть спойлер / Нажмите, чтобы скрыть |

## Navigation

- Shout quote (and its media icon) → `/shout/:shoutId`
- Reply line (and its media icon) → `/shout/:shoutId?comment=:replyToId`
- Comment body, its media icon, a URL written in it → `/shout/:shoutId?comment=:commentId`
- Avatar, author name, `@author` in the reply line, mentions → `/profile/:userId`
- Mobile: the overlay closes before navigating. Desktop: the sidebar stays open.

## Follow newest

- At the top (`scrollTop ≤ 48px`) the list follows new comments.
- Scrolling away shows «К новым ↑».
- The button hides and following resumes: on click; at `scrollTop ≤ 48px`; or, while scrolling up, when the topmost visible row is at most 5s older than the newest comment.

## Layout tokens

- Desktop width: `340px`; `main` gets a matching right margin (the sidebar never covers the feed)
- Mobile breakpoint: `max-width: 767px` → full-width overlay
- Panel top offset: sticky header `52px`
- Scrollbar on the left (`direction: rtl` on the scroller, `ltr` on its content)
- Row max height: `200px`; comment text clamp: 4 lines, 3 with a reply line
- Panel z-index below Lightbox (`z-50`), above ordinary content (~`z-40`)
