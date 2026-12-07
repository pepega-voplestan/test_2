# Research: Live Comments Feed Sidebar

**Feature**: `012-comments-feed` | **Date**: 2026-11-04

## Decisions

Decisions 1, 3 and 5 were revised on 2026-12-07 with the product brief; the superseded choice is kept under "Alternatives considered".

### 1. Data source for initial fill

**Decision**: Dedicated `GET /api/v1/comments` — flat, newest-first, `limit=100`, with `excludeMine` / `excludeMyShouts`; each comment carries a summary of its parent shout.

**Rationale**: The feed must not show the viewer's own comments or comments on the viewer's shouts (they already arrive as notifications), and must show the newest 100 comments. The shouts feed can do neither: it has no such filters, and a page of shouts yields an arbitrary number of comments. The comment DTO is shared with the shouts feed through `enrichComments`, so both stay identical.

**Alternatives considered**: Reuse `GET /api/v1/shouts?limit=40&sortBy=new` and flatten nested comments — the original choice, superseded: no author filters, no fixed comment count. Filtering client-side after that fetch — rejected: the buffer would be short by however many rows were filtered out.

### 1a. Applying the exclusions to live events

**Decision**: `new_comment` carries the same shout summary; the client drops events for own comments, own shouts and deleted shouts, and ignores an event without the summary.

**Rationale**: The event is broadcast to everyone, so the filter has to be per client, and the shout's author is not otherwise known to a client that never loaded the shout.

**Alternatives considered**: Per-user targeted events — rejected (the same broadcast also feeds the main feed). Fetching the shout on each event — rejected (N× requests).

### 2. Live transport

**Decision**: `useSSE` against shared `SSEProvider` for `new_comment`, `edit_comment`, `delete_comment`, `edit_shout`, `delete_shout`, `remove_shout`.

**Rationale**: Extension used an injected sse-bridge because it lived outside React; site already owns EventSource.

**Alternatives considered**: Polling — rejected (latency + load). Duplicate EventSource — rejected (docs mandate single shared connection).

### 3. Persistence

**Decision**: Buffer, unseen counter and reveals are in-memory; cold start rehydrates from the API. The desktop open/closed preference is stored in `localStorage` and survives refresh and sign-out/sign-in.

**Rationale**: The brief requires the open state to survive a refresh and a sign-out. It is a UI preference, not auth state, so Constitution I does not apply; the panel itself is still rendered only for a signed-in user, so a stored "open" never shows anything to a guest.

**Alternatives considered**: In-memory only — the original choice, superseded. `sessionStorage` — rejected: lost when the tab closes. A server-side user setting — rejected: more surface than a per-device layout preference needs.

### 4. Hard ignore (ЧС)

**Decision**: Do not port. Soft-hide only via `IgnoredUsersContext`.

**Rationale**: ЧС is extension-only chrome.storage; site already has native ignore.

### 5. Media presentation

**Decision**: Boolean attachment → a media icon at the end of the quote/text (alone when there is no text); never render `<img>` / video / YouTube in the sidebar.

**Rationale**: Constitution III — reclaimed media must not surface as broken images. The icon sits in a flex row next to the clamped text, so it stays visible even when the text is truncated.

**Alternatives considered**: Russian «[медиа]» text label on its own line — the original choice, superseded by the brief.

### 5a. Blur for tagged shouts

**Decision**: Blur per text fragment (`blurred` option of the shared content renderer) rather than one blur over the whole row; reveal on the first click via a capture-phase handler on the row.

**Rationale**: Avatars, nicknames and mentions must stay readable and clickable inside an otherwise blurred row, which a single overlay cannot do. Capturing the click on the row makes "first click reveals" hold for every clickable area and inline spoiler without each of them knowing about the blur.

### 6. Content rendering helpers

**Decision**: Extract compact spoilers/mentions/URLs into `web/utils/renderContent.tsx` for CommentFeed; leave full ShoutCard `ContentWithReadMore` in place for this PR unless extract is trivial.

**Rationale**: Design-first reuse without a risky mega-refactor of ShoutCard in the same PR. CommentFeed needs clamp-to-4-lines, not read-more.

**Alternatives considered**: Duplicate DOM string builders from extension — rejected (React site should use JSX). Full ShoutCard extract in this PR — deferred if it balloons the diff.

### 7. Pin expand for jump-to-comment

**Decision**: Add `forcePinnedExpanded` prop on `ShoutCard` that clears internal collapse state + `localStorage` key inside the component.

**Rationale**: Extension poked localStorage from outside — port notes forbid that from the feed module.

### 8. Layout

**Decision**: CSS class on `document.documentElement` (e.g. `comment-feed-open`) with `--comment-feed-width: 340px`; desktop `main` margin-right; mobile ≤767px full overlay.

**Rationale**: Parity with proven extension CSS; sticky header stays full width.

### 9. Provider placement

**Decision**: `CommentFeedProvider` inside `IgnoredUsersProvider` (needs `isIgnored`) and inside `SSEProvider` (needs `useSSE`), mounted from `App.tsx` so Header + Panel share state.

## Test coverage approach

Web — Vitest + Testing Library: mock `useSSE` / fetch hydrate; assert toggle, badge, exclusions, shout/parent-comment edits and deletes, soft-hide, media icon, tag blur, click targets, persistence, follow-newest. API — integration tests for the listing filters, the shout summary and both broadcast payloads. Manual quickstart for layout (left scrollbar, 200px rows), mobile overlay and pin jump.
