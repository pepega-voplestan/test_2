# Implementation Plan: Live Comments Feed Sidebar

**Branch**: `012-comments-feed` | **Date**: 2026-11-04 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/012-comments-feed/spec.md`

## Summary

Live comments sidebar as a first-class feature of the React web app: header toggle, right-side panel (desktop column / mobile overlay, scrollbar on the left), in-memory buffer of the newest 100 comments hydrated from a dedicated `GET /api/v1/comments` endpoint that excludes the viewer's own comments and comments on the viewer's shouts, live updates via existing SSE (with the same exclusions applied client-side), soft-hide via `IgnoredUsersContext`, blur for rows under tagged shouts via `ContentPreferencesContext`, compact rows with a media icon instead of attachments. Started as a port of the VopleXtender sidebar; extension-only concerns (chrome.storage, ЧС, sse-bridge) are dropped.

**Revision 2026-12-07**: the original plan was frontend-only and hydrated from `GET /api/v1/shouts?sortBy=new` (40 comments). That endpoint cannot filter by comment author or shout author, so the feed now has its own endpoint, and `new_comment` / `edit_comment` carry the extra data the client needs (shout summary, refreshed reply quote).

## Technical Context

**Language/Version**: TypeScript 5.2 on React 18 (existing `web/` app); Node.js + Express + Prisma (existing `api/`)

**Primary Dependencies**: React 18, Vite 5, existing `SSEProvider` / `useSSE`, `IgnoredUsersProvider`, `ContentPreferencesProvider`, `navigateTo`; Prisma + Zod on the API — no new runtime packages

**Storage**: Buffer, unseen counter and reveals are in-memory. The desktop open/closed preference is one `localStorage` key (`commentFeedPanelOpen`). One new DB index, `comments(created_at)`, for the global newest-first listing. Pin collapse continues to use the existing ShoutCard `localStorage` key internally when expanding for jump-to-comment

**Testing**: Vitest 4 + `@testing-library/react` under `web/tests/unit/`; Vitest + supertest integration tests under `api/tests/integration/`

**Target Platform**: Browser, desktop + mobile (≤767px overlay)

**Project Type**: Web frontend (`web/`) + API (`api/`); no `workers/` changes

**Performance Goals**: Single hydrate request (100 comments, fixed number of batched queries, no N+1); buffer cap 100; hydrate throttle ≥60s; no per-row `/shouts/:id` fetches

**Constraints**: Constitution I (no auth in localStorage); II (Russian UI); III (never advertise/render missing media as broken images — icon only); provider order `SSEProvider` → `ContentPreferencesProvider` → `IgnoredUsersProvider` → consumers; Russian `@[username:userId]` mention format

**Scale/Scope**: One new API route + two shared DTO helpers + one index; new context + 2–3 components + small ShoutCard prop + Header/App wiring + shared render helpers; docs via `/docs`

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-check after Phase 1 design.*

| Principle | Applicability | Assessment |
|---|---|---|
| I. Session-Based Authentication Only | Applies | Feature gated on existing session/`useAuth`; the exclusion flags of `GET /comments` require a session (401 otherwise). The `localStorage` key holds a UI preference only, never auth state, and the panel is rendered only for a signed-in user |
| II. Russian-Language UI Integrity | Applies | All UI strings Russian; mentions rendered from `@[name:id]`; relative time uses `plural` |
| III. Soft-Delete & Data Preservation | Applies (display) | Nothing is hard-deleted; the listing returns only live comments on live shouts and the client drops rows on the delete events. Media is shown as an icon, so reclaim cannot produce a broken `<img>`; `hasMedia` in the shout summary ignores reclaimed media (advertised state) |
| IV. Validated, Prisma-Mediated Data Access | Applies | `GET /comments` validates its query with the Zod `commentsListSchema` in `helpers/validation.js` and reads through Prisma only |
| V. Optimistic UI with Guaranteed Rollback | N/A | Sidebar is read-only; no mutations initiated from this UI |
| VI. Design-First, Tests Second | Applies | Context/panel designed for clarity; shared helpers extracted for reuse with ShoutCard render logic |
| VII. Minimal, Meaningful Comments | Applies | Comment WHY for hydrate upsert invariant, media-label choice, pin-expand ownership |
| Domain constraints | Applies | Gallery cap/exclusivity respected by treating any attachment as a boolean «has media»; single-level comments already in feed DTO |
| Dev workflow | Applies | Docs only via `/docs`; SSE consumer under correct providers; sequential tests |

**Result**: PASS — no Complexity Tracking entries.

## Project Structure

### Documentation (this feature)

```text
specs/012-comments-feed/
├── plan.md
├── research.md
├── data-model.md
├── quickstart.md
├── contracts/comment-feed-client.md
├── checklists/requirements.md
└── tasks.md
```

### Source Code (repository root)

```text
api/
├── prisma/
│   ├── schema.prisma                # MODIFIED: @@index([created_at]) on Comment
│   └── migrations/20261111000000_add_comments_created_index/   # NEW
├── src/
│   ├── routes/comments.js           # MODIFIED: GET /comments; new_comment carries `shout`, edit_comment carries `quote`
│   └── helpers/
│       ├── feed.js                  # MODIFIED: enrichComments (shared comment DTO), buildShoutSummary
│       ├── common.js                # MODIFIED: buildCommentQuote (reply-quote DTO incl. hasMedia)
│       └── validation.js            # MODIFIED: commentsListSchema
└── tests/integration/comments.test.js   # MODIFIED

web/
├── App.tsx                          # MODIFIED: CommentFeedProvider + panel mount
├── types.ts                         # MODIFIED: ShoutSummary, CommentQuote.hasMedia
├── components/
│   ├── Header.tsx                   # MODIFIED: CommentFeedToggle before bell
│   ├── CommentFeedToggle.tsx        # NEW
│   ├── CommentFeedPanel.tsx         # NEW
│   └── ShoutCard.tsx                # MODIFIED: forcePinnedExpanded prop
├── context/
│   └── CommentFeedContext.tsx       # NEW
├── utils/
│   ├── commentFeedPreview.ts        # NEW: previewText / hasAttachment helpers
│   ├── commentFeedTime.ts           # NEW: relative time via plural
│   └── renderContent.tsx            # NEW: InlineSpoiler + mention/URL render (extracted), `blurred` option
└── tests/unit/
    └── CommentFeed.test.tsx         # NEW
```

**Structure Decision**: State lives in `CommentFeedContext` (sibling under `IgnoredUsersProvider`) so Header toggle and Panel share one buffer/SSE subscription. Every comment the client receives carries its parent-shout summary, so the context keeps no separate per-shout cache. Display-only state (tag-blur reveals, scroll position) lives in `CommentFeedPanel`. On the API, the comment DTO and the reply-quote DTO are each built in one place (`enrichComments`, `buildCommentQuote`) and reused by the shouts feed, the flat listing and the comment routes. Compact content rendering is extracted to `web/utils/renderContent.tsx` so ShoutCard can later adopt it without blocking this feature (CommentFeed imports it first; ShoutCard may keep local copies until a follow-up if extract risk is high — prefer extract-and-reuse for CommentFeed at minimum).

## Complexity Tracking

*No violations — table intentionally omitted.*
