# Feature Specification: Live Comments Feed Sidebar

**Feature Branch**: `012-comments-feed`

**Created**: 2026-11-04

**Status**: Draft

**Input**: User description: "Port the live comments sidebar from the VopleXtender Chrome extension (`comment-sidebar.js`) into the Vopley.net React web app. Drop chrome.storage persistence, hard-ignore (ЧС), and the SSE bridge; use React + existing SSEProvider / IgnoredUsersProvider. Compact rows without avatars; attachments shown only as the Russian label «[медиа]». Auth-required header toggle before the notifications bell."

**Revision 2026-12-07**: Reworked against the product brief for a first-class comments feed. Supersedes the original port where they differ: a dedicated `GET /api/v1/comments` endpoint replaces hydrating from the shouts feed; buffer is the newest 100 comments; the viewer's own comments and comments on the viewer's shouts are excluded; attachments are a media icon instead of «[медиа]»; rows under tagged shouts are blurred; deleting a shout removes its rows; the scrollbar is on the left; the open state persists in `localStorage` across sign-out.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Open the live comments feed (Priority: P1)

A logged-in user clicks the comments icon in the header (immediately before the notifications bell) and a right-hand sidebar opens showing the newest 100 comments, newest on top, excluding the user's own comments and comments on the user's own shouts. Each row is at most 200px tall and shows, in order: a one-line quote of the parent shout; if the comment replies to another comment, a reply line (reply icon, `@author` of the parent comment, its quoted text to the end of the line); the author line (avatar as tall as the text, nickname, time); the comment text, one to four lines (three when the reply line is present). An attachment is shown as a media icon at the end of the quote or text, or alone when there is no text. Closing the panel hides it; reopening keeps working against the live buffer.

**Why this priority**: Without the toggle + initial list, there is no feature. This is the MVP slice.

**Independent Test**: Sign in, click the comments icon, verify the panel opens with rows (or the empty Russian placeholder) and closes again on a second click.

**Acceptance Scenarios**:

1. **Given** a logged-in user, **When** they look at the header, **Then** they see a comments-feed button between search and the notifications bell.
2. **Given** the panel is closed, **When** they activate the button, **Then** a sidebar opens with aria-label «Лента комментов» and either comment rows or «Пока нет комментов — ждём обновления…».
3. **Given** the panel is open, **When** they activate the button again, **Then** the panel closes and the main feed returns to full width.
4. **Given** a guest (not logged in), **When** they view the header, **Then** the comments-feed button is absent.

---

### User Story 2 - Receive live comment updates (Priority: P1)

While the user is signed in, new comments appear at the top of the feed in real time; edits update the matching row; deletes remove it. If the panel is closed, the toggle icon is highlighted (the same white as on hover) while there are unseen comments. Opening the panel clears the highlight.

**Why this priority**: Live updates are the core value over a static list; without SSE the port is incomplete.

**Independent Test**: With the panel open, create/edit/delete a comment from another session (or simulated SSE) and verify the sidebar reflects each change; with the panel closed, verify the toggle is highlighted and clears on open.

**Acceptance Scenarios**:

1. **Given** the panel is open and stick-to-top is active, **When** a `new_comment` event arrives, **Then** a new row is prepended and the list stays scrolled to the newest items.
2. **Given** a comment is already in the buffer, **When** an `edit_comment` event arrives with new content, **Then** that row's body updates in place.
3. **Given** a comment is in the buffer, **When** a `delete_comment` event arrives, **Then** that row is removed; if the buffer becomes empty, the empty placeholder is shown.
4. **Given** the panel is closed, **When** new comments arrive, **Then** the toggle icon is highlighted (no counter); **When** the user opens the panel, **Then** the highlight clears.
5. **Given** a `new_comment` event for the viewer's own comment, for a comment on the viewer's shout, or for a comment on a soft-deleted shout, **When** it arrives, **Then** it is ignored (no row, no highlight).
6. **Given** comments of a shout are in the buffer, **When** `delete_shout` / `remove_shout` arrives for it, **Then** all of its rows are removed; **When** `edit_shout` arrives, **Then** their shout quote updates.
7. **Given** a row replies to another comment, **When** that comment is edited, **Then** the reply line shows the new text; **When** it is deleted, **Then** the reply line shows «Комментарий удалён».

---

### User Story 3 - Soft-hide ignored authors (Priority: P2)

Comments from users on the site's ignore list appear as a soft-hide overlay («Контент от этого пользователя скрыт») matching CommentCard; clicking reveals that row for the session. Removing someone from ignore restores full rows.

**Why this priority**: Parity with the rest of the site; without it ignored users leak into the sidebar.

**Independent Test**: Ignore a user who has a comment in the buffer; verify overlay; reveal; un-ignore and verify full content returns.

**Acceptance Scenarios**:

1. **Given** an author is ignored and the comment is not yet revealed, **When** the row renders, **Then** only the shout quote and the soft-hide overlay are shown (no body/media label).
2. **Given** the overlay is visible, **When** the user clicks it, **Then** the full comment row is shown for that comment id until ignore state changes.
3. **Given** a user is newly added to ignore, **When** their comments are in the buffer, **Then** those rows return to the overlay (previous reveals cleared for that user).
4. **Given** the shout's author is ignored, **When** a row under it renders, **Then** the shout quote is not rendered.
5. **Given** an ignored user commented under their own shout, **When** the list renders, **Then** that row is not rendered at all (no overlay, no highlight); un-ignoring restores it.

---

### User Story 4 - Jump from a feed row to the comment (Priority: P2)

Clicking a comment body (or its media icon, or a link written in it — links are plain text) navigates to `/shout/:shoutId?comment=:commentId`. Clicking the shout quote navigates to `/shout/:shoutId`; clicking the reply line navigates to the parent comment (`/shout/:shoutId?comment=:replyToId`). Clicking an avatar, a nickname or an `@mention` (including the one in the reply line) opens that user's profile. On the standalone shout page a pinned shout is always expanded and has no collapse control, and the stored collapse preference is left untouched. On mobile overlay layout, navigating closes the panel; on desktop it stays open.

**Why this priority**: Discovery without navigation is incomplete; pin expand is required for jump reliability.

**Independent Test**: Click a row → land on shout page focused on the comment; with a pinned shout, verify it is expanded with no collapse control; on a narrow viewport, verify the overlay closes after navigate.

**Acceptance Scenarios**:

1. **Given** a visible comment row, **When** the user clicks the comment text (not a spoiler/mention/url), **Then** they navigate to `/shout/:id?comment=:commentId`.
2. **Given** a visible shout quote, **When** the user clicks it, **Then** they navigate to `/shout/:id`.
3. **Given** the target shout is pinned, **When** the user jumps to a comment on it, **Then** the shout page shows it expanded (no collapse control, stored preference unchanged) and the comment element is scrolled into view.
4. **Given** a mobile viewport (≤767px) with the overlay open, **When** the user navigates from a row, **Then** the overlay closes.

---

### User Story 5 - Mobile full-width overlay (Priority: P3)

On viewports ≤767px the open panel covers the full width as an overlay (main content hidden/non-interactive) instead of shrinking the feed beside a 340px column.

**Why this priority**: Desktop sidebar already delivers value; mobile layout is required for usable phones but secondary to P1/P2.

**Independent Test**: Open the panel at ≤767px width; verify full-bleed overlay and that closing restores the main content.

**Acceptance Scenarios**:

1. **Given** a viewport ≤767px, **When** the panel opens, **Then** it spans the full width below the sticky header and the main feed is not interactable behind it.
2. **Given** a viewport >767px, **When** the panel opens, **Then** it overlays the right edge (~340px) below the sticky header, and the main column does not move.

---

### User Story 6 - Tagged shouts are blurred (Priority: P2)

A shout can carry a tag: Спойлер, Политика or NSFW. In the feed, the quote of a tagged shout and every comment on it are blurred — the shout quote, the reply quote, the comment text and media icons, but not avatars, nicknames or `@mentions`. The first click removes the blur from that row, the second one navigates. With «Показывать NSFW контент» / «Показывать политический контент» enabled in the profile, rows under the matching tag are not blurred. Inline `||spoilers||` written by users are mirrored as-is regardless of those settings.

**Why this priority**: Parity with the main feed's content gating; without it the sidebar leaks content the user chose not to see.

**Independent Test**: Comment on an NSFW shout from another session; the row is blurred; first click reveals, second navigates; enable the profile setting and the next such row is not blurred.

**Acceptance Scenarios**:

1. **Given** a comment on a shout tagged `spoiler`, `nsfw` or `politics` and default settings, **When** the row renders, **Then** its quotes, text and media icons are blurred while the avatar, nickname and mentions are not.
2. **Given** a blurred row, **When** the user clicks its blurred content, **Then** the blur is removed and no navigation happens; **When** they click again, **Then** they navigate to the matching shout/comment.
3. **Given** a blurred row, **When** the user clicks an avatar, nickname or mention, **Then** they go to the profile directly.
4. **Given** `showNsfw` (or `showPolitics`) is enabled, **When** a row under an `nsfw` (or `politics`) shout renders, **Then** it is not blurred; a `spoiler` tag is blurred regardless.
5. **Given** a mobile overlay, **When** the user makes the revealing click, **Then** the overlay stays open.

---

### Edge Cases

- Hydrate from `GET /api/v1/comments` must upsert into the buffer and MUST NOT drop rows that arrived via SSE during the fetch; removal remains exclusive to the delete events.
- Buffer capped at 100 newest comments; older rows fall off.
- A hydrate response that arrives after the viewer changed (sign-out / another sign-in) is discarded — the listing was filtered for the previous viewer.
- A `new_comment` event without the `shout` summary is ignored: without the shout's author the own-shout rule cannot be applied.
- «К новым ↑» also disappears when the user scrolls up to a row no more than 5 seconds older than the newest comment. That tolerance applies only while scrolling up, so a burst of near-simultaneous comments cannot stop the user from scrolling away.
- Hydrate requests are throttled (≥60s between non-forced calls) to avoid 429 storms on reopen/visibility.
- Media-only shouts/comments show only the media icon — never broken image tags. A shout with neither text nor media shows «—».
- Sticky «К новым ↑» appears when the user scrolls away from the top; clicking jumps to newest.
- Tab visibility / coming back online triggers a throttled rehydrate and refreshes dirty UI.
- Extension-only ЧС (hard ignore) and chrome.storage persistence are out of scope — not ported.

## Requirements *(mandatory)*

### Functional Requirements

- **FR-001**: Logged-in users MUST see a comments-feed toggle in the header immediately before the notifications bell; guests MUST NOT.
- **FR-002**: Activating the toggle MUST open/close a right-side panel labeled «Лента комментов».
- **FR-003**: Initial fill MUST come from `GET /api/v1/comments?limit=100&excludeMine=true&excludeMyShouts=true` — the newest 100 live comments on live shouts, excluding the viewer's own comments and comments on the viewer's shouts.
- **FR-004**: Live changes MUST be driven by site SSE events (via existing `SSEProvider` / `useSSE`): `new_comment`, `edit_comment`, `delete_comment`, `edit_shout`, `delete_shout`, `remove_shout`. The exclusions of FR-003 MUST also be applied to `new_comment`, using the `shout` summary carried by the event.
- **FR-005**: Each comment (listing and `new_comment`) MUST carry a summary of its parent shout (`id`, `userId`, `content`, `isDeleted`, `visibilityTag`, `hasMedia`); the client MUST NOT N× fetch `/shouts/:id` per row.
- **FR-006**: Rows MUST render the avatar as tall as the nickname text; attachments MUST render only as a media icon (at the end of the quote/text, or alone when there is no text), never as embeds/thumbnails.
- **FR-015**: When a comment has `replyToId`/`quote`, the row MUST show a reply line (reply icon, `@name:` profile link, quoted text; «Комментарий удалён» / ignored-author copy otherwise; clickable jump to the parent comment when allowed). It MUST follow edits and deletion of the parent comment.
- **FR-016**: Sidebar bodies and shout quotes MUST keep `||spoiler||` / `@[name:id]` tokens for rich render; URLs in the sidebar MUST stay plain text (no external navigation from the panel).
- **FR-017**: Buffer MUST keep at most the 100 newest comments (no pagination).
- **FR-018**: Rows under a shout tagged `spoiler` MUST be blurred; rows under `nsfw` / `politics` MUST be blurred unless the viewer's `showNsfw` / `showPolitics` setting is on. Blur MUST cover quotes, text and media icons and MUST NOT cover avatars, nicknames or mentions. The first click reveals the row, the second navigates.
- **FR-019**: A row MUST be at most 200px tall; the comment text MUST be clamped to four lines (three with a reply line).
- **FR-020**: The panel's scrollbar MUST be on its left side, on desktop and mobile.
- **FR-021**: «К новым ↑» MUST appear when the user scrolls away from the newest comment and MUST disappear, resuming auto-follow, on click or when the user scrolls back to the newest comment (±5 seconds by comment time).
- **FR-007**: Comment bodies MUST render `@[username:userId]` mentions, URLs, and `||spoiler||` tokens consistently with the site.
- **FR-008**: Ignored authors MUST soft-hide like CommentCard; hard-ignore from the Chrome extension MUST NOT be implemented. The shout quote MUST NOT render when the shout's author is ignored, and a row where the ignored author comments under their own shout MUST NOT render at all.
- **FR-009**: Unseen comments while the panel is closed MUST highlight the toggle icon (no counter), and only if the panel was collapsed; opening clears unseen.
- **FR-010**: Desktop open state MUST overlay the sidebar without shifting main content; mobile (≤767px) MUST use a full-width overlay.
- **FR-011**: Navigation from a row MUST use the existing SPA router; mobile overlay MUST close on navigate.
- **FR-012**: On the standalone shout page a pinned shout MUST be always expanded with no collapse control, via a ShoutCard prop, and MUST NOT modify the stored collapse preference.
- **FR-013**: Comment buffer and reveals (soft-hide, tag blur) MUST be in-memory only. The desktop open/closed state MUST persist in `localStorage` (UI preference, not auth) across refresh and across sign-out/sign-in; the panel is shown only to a signed-in user. Mobile overlay MUST start closed after refresh and MUST close the panel when navigating away from a feed row (including @mentions). Desktop navigation from the feed MUST keep the panel open.
- **FR-014**: All new user-visible strings MUST be Russian with correct declensions.

### Key Entities

- **CommentFeedItem**: Client-side row — comment id, shout id, author id/name/avatar, content, timestamp, comment attachment flag, shout preview text, shout attachment flag, shout tag, reply target + quote.
- **ShoutSummary**: Parent-shout context sent by the API with every comment (listing and `new_comment`) — id, author id, content, deleted flag, visibility tag, has-media flag.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: A signed-in user can open the comments feed and see recent comments within one hydrate round-trip of opening (or immediately if already hydrated).
- **SC-002**: New comments from other users appear in the open panel without a page reload.
- **SC-003**: No row ever renders a broken media image; attachment presence is always the media icon.
- **SC-004**: Guests never see the toggle; ignored authors are soft-hidden.
- **SC-005**: Jump-to-comment works for normal and collapsed-pinned shouts on desktop and mobile.

## Assumptions

- The shouts feed cannot filter out the viewer's own comments or own shouts, so the feed uses its own endpoint, `GET /api/v1/comments`.
- `SSEProvider` already delivers the needed events to authenticated users; `new_comment` and `edit_comment` are extended with the shout summary and the refreshed reply quote.
- Russian UI copy matches the extension strings already in production use on VopleXtender.
- Pin collapse continues to use its existing `localStorage` key inside ShoutCard only.
