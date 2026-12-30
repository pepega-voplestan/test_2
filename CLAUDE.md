# Vopley.net

<!-- Use /docs command when updating documentation — do not edit CLAUDE.md manually -->

> **IMPORTANT — updating docs**: If asked to update or edit CLAUDE.md (or any file in `docs/`), you MUST invoke the `/docs` skill from `.claude/commands/docs.md` instead of editing files directly. Never manually edit CLAUDE.md or `docs/*.md` — always go through `/docs`.

<!-- ESSENTIAL:START — Project core. Update via /docs command, do not touch manually -->

Twitter/X-style social media app ("shouts" = posts). Russian UI. Stack: React 18 + TypeScript + Vite / Node.js + Express + Prisma + PostgreSQL / BullMQ + Redis / Docker + Nginx

## Quick Start

```sh
make install          # install all deps (root + api + web + workers) + husky hooks
cd web && npm run dev # API (port 3000) + Vite (port 5173) via concurrently
make local            # Docker local dev (port 3006, hot-reload, isolated volumes)
make prod             # Docker production (ports 80/443)
```

## Makefile Targets

| Target | Description |
|--------|-------------|
| `make prod` / `make local` | Start production / local containers |
| `make deploy` / `make deploy-local` | Backup + rebuild + start |
| `make logs` / `make logs-local` | Follow logs |
| `make backup` / `make backup-upload` | Backup volumes / + rclone to Google Drive |
| `make restore` | Restore latest backup (or `TIMESTAMP=YYYYMMDD_HHMMSS`) |
| `make test` / `make test-web` / `make test-workers` / `make test-all` | Run API / web / workers / all tests |
| `make db-pull` / `make db-pull-local` | ⚠️ **Broken** — still runs `sqlite3` against `/data/app.db`, which no longer exists post-Postgres migration. See [infra docs](docs/infra.md) |

## Core Principles (Non-Negotiables)

- **Session auth only** — never suggest JWT or localStorage for auth state
- **Russian UI** — all user-visible strings in Russian with correct declensions; never introduce English-language UI copy
- **Soft-delete everywhere** — `is_deleted=1` (user), `is_deleted=2` (banned). Never hard-delete *rows* — content, media, or the link rows joining them — except notifications (14-day TTL). Stored media *files* are governed separately and may be reclaimed (never deleting a row) on four grounds: unreachable by every display surface; never published after a safety window; referenced only by `is_deleted=1` content after a grace period of a few days; or belonging to a named file class past its own retention window, clocked from media creation. The first three reclaim media **wholesale** and never apply while live content can reach it. The fourth is per-file-class and *does* reach live content, but only under four limits — the attachment must survive, loss must be visible and never a failure, removal must be crash-safe and offer a preview mode, and a window that is absent/zero/negative/unparseable must make the sweep remove nothing and fail loudly (never silently default or clamp). Never reclaim files on any ground for `is_deleted=2` (unban restores wholesale), for a user's GIF library, or for avatars; animated media never loses a file to age. Past the grace period restore is text-complete but not media-complete, and that loss must be visible, never a broken image. *(Constitution v5.1.0 §III — governing rule. All four grounds are LIVE: the first three via `specs/008-reclaim-unused-media/`, the fourth via `specs/011-media-retention-windows/` (`image-variant-expiry` daily 04:00, `video-expiry` daily 04:30). Retention windows are **hardcoded constants** in `workers/src/helpers/retention.ts`, never env vars — v5.1.0 requires only that a window be declared in exactly one place, and a constant also makes the fail-closed rule structural. **Caveat**: the deleted-content grace period is clocked from content CREATION, not deletion — no `deleted_at` column exists (spec D3) — so deleting content older than `MEDIA_DELETED_GRACE_DAYS` makes its media reclaimable on the next sweep. Restore is media-complete only for recently *created* content, which is weaker than §III promises.)*
- **Bounded media gallery per post/comment** — an ordered gallery of up to 5 images OR one YouTube embed, never both; backend enforces the cap and the exclusivity, frontend gates as secondary guard. GIFs (uploaded or Giphy-sourced) and video are never part of a gallery — a single GIF or video attachment outside a gallery is unaffected. Galleries are immutable once published (no edit-time add/remove/reorder). *(Constitution v3.0.0. Shipping in stages — Stage 1 shipped, see `specs/006-multi-media-gallery/`; remaining Stage 3 work is reordering pending items while composing only.)*
- **Only reachable image variants exist** — still images get `960`+`1600` (no `320`), animated GIFs get `320`+`960` (no `1600`, they play from `original.gif`); a single-frame GIF in the personal library keeps all three. `960.webp` exists for every kind and is never reclaimed — `media-nginx.conf` degrades any missing WebP variant to it. `buildMedia` must never advertise a variant that was not written, and must never present a reduced copy as though it were the full one. *(Feature 008 US1; the advertisement rule is Constitution §III "Advertised state". A still image's variant set is now **age-dependent**: both copies while fresh, `960` only once `image-variant-expiry` has removed the `1600` at 7 days. `buildMedia` then omits `full` entirely — never substituting `url`, which would present the display copy as the full one — and the Lightbox falls back to `url`. A single-frame library GIF keeps all three at any age.)*
- **Single-level comments** — no nested replies; `parent_id` on shouts is legacy/unused
- **Optimistic UI + rollback** — likes, deletes, poll votes update immediately, revert on error
- **One pinned shout max** — admin-managed; prepended only to "new" tab first page
- **Prisma for all DB access** — raw SQL only for migrations or extreme edge cases
- **Zod for all input validation** — schemas in `helpers/validation.js`, shared across routes
- **Design-first, tests second** — design components for correctness and clarity on their own merits; never shape production code primarily for test convenience. A test-only seam is OK only if it doesn't compromise the design. *(Constitution v3.1.0 §VI)*
- **Structured logs, two levels** — use `createLogger`/`startFlow`, never `console.*`; `info` or `error` only; never log emails, codes, logins, post or search text. Rules in [logging docs](docs/logging.md)
- **Minimal, meaningful comments** — comments must be sparse and explain the non-obvious (WHY, invariants, gotchas); no comments that restate the code. Prefer self-explanatory names. *(Constitution v3.1.0 §VII)*

## Common Mistakes to Avoid

- **`visibility_tag` strip** — backend strips spoiler/nsfw if no `media_id`; frontend blocks selection too but is not the only guard; both must be in sync
- **SSEProvider order** — `SSEProvider` must be ancestor of `NotificationsProvider`, `CommentFeedProvider`, and any `useSSE` consumer; `CommentFeedProvider` must sit under `IgnoredUsersProvider`; wrong order = silent runtime errors
- **Admin panel fatality in prod** — any uncaught error in `admin.js` exits with code 1 in production; always test admin changes before deploying
- **`@mention` token format** — serialized as `@[username:userId]`, not plain `@username`; rendering, char counting, and notification extraction all depend on this exact format
- **Notification dedup** — reply notification suppressed if commenter already mentioned in the same comment; both cases in `routes/comments.js`; don't split this logic
- **Pinned shout** — setting a new pin via admin does NOT auto-unpin the previous; verify behavior when touching pin-related features
- **Test isolation** — tests run sequentially; never introduce `describe`-level parallelism or shared mutable state between test files
- **`bcrypt` rounds** — 10 in prod, 4 in tests; set via env in `tests/setup.js`; don't hardcode rounds in business logic
- **Rate limit fallback** — upload + shout-create rate limit falls back to IP if unauthenticated; test both auth states when touching these endpoints
- **`user_gifs` protects media** — a personal-library GIF is attached to no post, so any reclaim/orphan check consulting only `shout_media`/`comment_media` deletes every user's saved library. Use `hasLiveReference`/`hasAnyReference` in `workers/src/helpers/media-refs.ts`; never open-code the reference check
- **`buildMedia` can return a video DTO with no `url`** — an expired video (`media_meta.reclaimed.video`) yields `{ type: "video", expired: true, width, height }` with no `url` and no `thumb`. Every `<video src=…>` call site must branch on `expired` and render the Russian tombstone; TypeScript will NOT catch a miss, because React types `src` as optional. Same for an expired image's `full`, which is omitted rather than repointed at `url`
- **`/api/v1/events` (exact path) is the SSE stream** — event routes live under `/api/v1/events/:slug…`, mounted after it; never add a route on the bare path. The slug is the only event address (web `/:slug` and `/events/:slug`; no short paths)
- **System account «🛡️ Администрация»** (`SYSTEM_USER_ID` / `SYSTEM_USER_NAME` in `api/src/helpers/system-user.js`, created by the 014 migration) sends event notifications; the emoji is deliberate — usernames cannot contain one, so it cannot be impersonated; it is excluded from search, user listings and mention autocomplete, and test `cleanDb()` keeps it. New user listings must exclude it too
- **`express.json` is skipped for `/admin`** (`api/src/app.js`) — AdminJS parses its own request bodies and throws `WrongArgumentError` on an already-parsed one, which breaks every admin action
- **No job changes an event award after fixing it** — `event-phase` only creates awards at `ends_at`; after «Выбрать игру до» open awards wait for the admin («Подарено»/«Аннулировать»), and the event stays visible read-only (`delivering`) until all are final. Rewards are rows in `game_config.rewards` (no prize table, no stock, no Steam price check); the API's and worker's award calculations must match `contracts/points-awards-cases.json`
- **`buildMedia` can return `undefined`** — it does so once `media_meta.reclaimed.files` is true, so the media row outlives its files. Every caller must treat `undefined` as "no media" (`...(media ? { media } : {})`), never assume a DTO; `buildGallery` already filters and collapses below two survivors

## Key Reference Files

| Task | File(s) |
|------|---------|
| Add a new API route | `api/src/routes/index.js` (mount) + existing route as template |
| Add DB model / column | `api/prisma/schema.prisma` → `prisma migrate dev` |
| Add input validation schema | `api/src/helpers/validation.js` |
| Enrich feed with new joined data | `api/src/helpers/feed.js` — `enrichFeed()` |
| Add SSE broadcast event | `api/src/sse.js` (emit) + `web/context/SSEContext.tsx` (consume) |
| Add targeted SSE notification | `api/src/sse.js` — `broadcastToUser()` |
| Add a new social platform | `api/src/helpers/socials.js` + `web/components/ProfileSocials.tsx` |
| Add a new notification type | `api/src/routes/comments.js` or `shouts.js` + `web/context/NotificationsContext.tsx` |
| Add a new embed type | `web/components/ShoutCard.tsx` — `extractEmbeds()` |
| Change gallery/attachment behavior | `web/hooks/useMediaAttachments.ts` (shared client state, both composers) + `api/src/helpers/attachments.js` (server-side enforcement, sole writer of `ShoutMedia`/`CommentMedia`) |
| Add a new admin resource | `api/src/admin.js` |
| Change logging / log shipping | `api/src/logger.js` + `workers/src/logger.ts` (copies), `api/src/request-log.js`, `alloy/config.alloy`, `log_format` in `nginx*.conf` |
| Add a new background job | `workers/src/jobs/` (create with `createJobWorker`) + register in `workers/src/index.ts` (+ `queues.ts`, `scheduler.ts`) |
| Change which image variants are generated | `api/src/routes/upload.js` + `api/src/routes/gifs.js` (writers) + `api/src/helpers/media.js` — `buildMedia` (DTO) + `web/types.ts` |
| Change media file reclamation | `workers/src/jobs/media-reclaim.ts` (unreachable/orphaned) + `image-variant-expiry.ts` / `video-expiry.ts` (age-based) + `workers/src/helpers/reclaim.ts` — `performReclaim` (crash-safe removal, sole deletion path) + `media-refs.ts` (what protects media) + `retention.ts` (the two age windows, constants not env) |
| Change char counting logic | `api/src/helpers/common.js` + `web/tests/unit/effectiveLength.test.ts` |
| Add a new context provider | Follow order in `web/App.tsx` (see provider order in [web docs](docs/web.md)) |
| Change live comments sidebar | `web/context/CommentFeedContext.tsx` + `CommentFeedPanel.tsx` / `CommentFeedToggle.tsx` + Header slot; data from `GET /comments` and the `new_comment`/`edit_comment` payloads in `api/src/routes/comments.js` (feature 012) |
| Events platform (feature 014) | `api/src/events/` (shell: services, `phase.js`, `play.js` `withPlayTx`, locks, notifier) + one folder per mechanic in `api/src/events/mechanics/<name>/` (rules, awards, service, router, admin) + `api/src/routes/events.js` + admin in `api/src/admin-event-*.js(x)` + `workers/src/jobs/event-phase.ts` (the only event job; no email; award calculation in `workers/src/mechanics/`) + `web/events/` (shell) and `web/events/mechanics/<name>/`. Front ends are picked by `events.frontend` and tied to a mechanic: `api/src/events/frontends.js` `FRONTENDS` ↔ `web/events/frontends.ts` (drift test `web/tests/unit/eventFrontends.test.ts`); spec `specs/014-events-platform/` |
| Extend search (add type) | `api/src/routes/search.js` — add handler to `searchHandlers` map + Zod enum |

<!-- ESSENTIAL:END -->

## Detailed Documentation

- [API](docs/api.md) — routes, endpoints, DB schema, SSE events, notifications, env vars, backend conventions
- [Web](docs/web.md) — components, contexts, hooks, frontend conventions, mobile/iOS rules, architecture
- [Testing](docs/testing.md) — test setup, fixtures, CI/CD, linting
- [Logging](docs/logging.md) — what to log and how, request ids, breadcrumbs, nginx log, Grafana Cloud shipping and alerts
- [Infrastructure](docs/infra.md) — Docker services, workers/jobs, backup/restore, known tech debt

<!-- SPECKIT START -->
For additional context about technologies to be used, project structure,
shell commands, and other important information, read the current plan
at specs/014-events-platform/plan.md
<!-- SPECKIT END -->
