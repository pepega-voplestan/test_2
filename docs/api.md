# API Reference

## Repository Structure (api/)

```
api/src/
├── server.js           # Entrypoint: dotenv, imports app.js, seeds settings
├── app.js              # Express app factory: middleware, session, admin, swagger, routes
├── admin.js            # AdminJS panel setup + custom dashboard
├── admin-dashboard.jsx # Custom AdminJS dashboard: analytics, timelines, top creators
├── swagger.js          # OpenAPI 3.0.3 spec (dev only, blocked in prod)
├── db.js               # Prisma client
├── logger.js           # Structured logger, request context, startFlow breadcrumbs (see logging.md)
├── request-log.js      # Request line + final error middleware
├── auth.js             # Password hashing, session auth utilities
├── email.js            # Email via nodemailer + Resend SMTP
├── sse.js              # SSE: client registry, broadcast, broadcastToUser, heartbeat
├── routes/
│   ├── index.js            # Mounts all routers via mountRoutes(app)
│   ├── auth.js             # Register, login, logout, password reset
│   ├── shouts.js           # Shout CRUD + replies + single fetch + poll creation
│   ├── comments.js         # Comment CRUD + flat GET /comments listing + reply/mention notifications
│   ├── likes.js            # Shout and comment like toggles
│   ├── users.js            # User profile + mentions autocomplete + email change
│   ├── upload.js           # Media and avatar upload
│   ├── announcements.js    # Announcement read/write
│   ├── notifications.js    # Notification fetch + mark-read
│   ├── ignored-users.js    # Ignored users list, add, remove
│   ├── polls.js            # Poll voting
│   ├── search.js           # User + shout full-text search via pg_trgm; respects session NSFW/politics prefs
│   └── socials.js          # Social links CRUD (14 platforms)
└── helpers/
    ├── common.js           # asyncHandler, utcTimestamp, buildCommentQuote (reply-quote DTO, shared by feed + comment routes)
    ├── feed.js             # enrichFeed: joins users/media/likes/polls onto rows; enrichComments: shared comment DTO; buildShoutSummary: parent-shout context sent with a comment
    ├── media.js            # Sharp processing, GIF handling, avatar generation
    ├── mentions.js         # extractMentionedUserIds, buildSnippet
    ├── socials.js          # Platform validation, URL normalization, display extraction
    └── validation.js       # Zod schemas shared across routes
```

## API Endpoints

All prefixed `/api/v1/`. Auth = session cookie required. Full spec at `/api/docs` (dev only).

| Method | Path | Auth | Description |
|--------|------|------|-------------|
| GET | `/events` | Yes | SSE stream — active authenticated session only; 401 for anonymous/banned/deleted |
| GET | `/steam/app/:appId` | — | Steam store proxy (1h cache, avoids CORS) |
| POST | `/auth/register/send-code` | — | Send email code (rate: 20/min; blocked if `registration_open=false`) |
| POST | `/announcements` | Secret | Replace announcement (requires `ANNOUNCEMENTS_SECRET`; soft-deletes all previous) |
| GET | `/users/mentions` | — | All non-banned users for @mention autocomplete |
| GET | `/shouts` | — | `limit` (default 25, max 50), `sortBy=new\|popular`; `new` paginates by `cursor` (ISO `created_at`), `popular` by `offset` (+ `popularSort=likes\|comments`, 7-day window) |
| GET | `/comments` | Optional | Flat comment listing (`is_deleted=0` comments on `is_deleted=0` shouts only): `sort=new\|old`, `limit` (default 40, max 100), `cursor` (ISO `created_at`); `excludeMine=true` / `excludeMyShouts=true` drop own comments / comments on own shouts (401 without session). Returns `{ comments, hasMore, nextCursor }`; each item is the feed comment DTO + `shout: { id, userId, content, isDeleted, visibilityTag, hasMedia }` (the shout summary from `buildShoutSummary`; `hasMedia` ignores reclaimed media). Used by the comments feed sidebar (feature 012) with `limit=100` and both exclusion flags |
| GET | `/search` | — | `q`, `type=shouts\|users`, `userId?`, `limit`, `offset`; NSFW/politics filtered by session prefs (guests default both off); frontend hides from unauthenticated users |
| PUT | `/shouts/:id` | Yes | Edit shout content (author only, within 60s of creation; `EDIT_WINDOW_MS`) |
| PUT | `/comments/:id` | Yes | Edit comment content (author only, within 60s of creation; `EDIT_WINDOW_MS`) |
| POST | `/upload/media` | Yes | ≤`ORIGINAL_QUALITY_MAX_BYTES` (10MB) JPG/PNG/WebP/GIF/MP4; images generate 320/960/1600px WebP. JPG/PNG also keep a lossless, metadata-stripped `original.<ext>` served at full size for 24h (see Original-Quality Uploads) |
| POST | `/upload/avatar` | Yes | ≤2MB; generates 64/128/256px square WebP |
| GET | `/notifications` | Yes | Cursor-paginated (14-day window, default 20, max 50); `cursor` = ISO timestamp |
| PATCH | `/notifications/read-batch` | Yes | Mark batch as read (max 50 ids) |
| POST | `/users/:id/ignore` | Yes | Ignore user (max 3 total) |
| POST | `/polls/:pollId/vote` | Yes | `{ optionIds: string[] }` — one-time, 400 on re-vote |
| GET | `/events/:slug` | Yes | Event page state (feature 014): event (incl. `mechanic`, `frontend`, `phase`), eligibility, `me` (incl. `steam_url`), own awards, `server_now`, and the mechanic's `game` block (points: rules, progress, next play, top list, own place) |
| POST | `/events/:slug/join` | Yes | `{ steam_url }` — join with a `profiles/<steamID64>` or `id/<nickname>` link, a bare nickname or a bare SteamID64 (`active` only; eligibility checked). A nickname is resolved to the SteamID64 by `events/steam-profile.js` `resolveSteamProfile`, before the transaction: first by Steam's Web API `ISteamUser/ResolveVanityURL` when `STEAM_API_KEY` is set (its no-match is final; any other failure falls through), then by Steam's public `?xml=1` profile (400 unknown nickname, 503 Steam unreachable — not 502, which Cloudflare would replace with its own page; the lookup retries once after 0.7 s on a timeout, network error, 429 or 5xx and logs the cause of a failure); only the SteamID64 is stored. 409 «Этот профиль Steam уже участвует» when the steamID64 is already in the event |
| PUT | `/events/:slug/steam-profile` | Yes | `{ steam_url }` — change one's own link, same forms as join (`active` only; after that only the admin can); 404 if not joined |
| POST | `/events/:slug/act` | Yes | Points mechanic only (mounted from `mechanics/points/router.js`): one spin, body `{ idempotency_key }`; requires having joined; 429 with `next_play_at` when the day's plays are used; a replay returns the stored result with `replayed: true`; answers `{ result, replayed, game, server_now }` |
| PUT | `/events/:slug/awards/:id/choice` | Yes | `{ app_url }` — choose / replace an award's game with a Steam store link (`claiming` only; any open status: `pending_choice`, `chosen`, `rejected`). No price check: the choice is just `{ app_id, app_url }`; the admin checks the price before «Подарено». In `delivering` it answers «Выбор игры закрыт» |

**Event routes (feature 014)** — full contract in `specs/014-events-platform/contracts/events-api.md`. Guests get 401 before any lookup. The slug is the only address (web `/:slug` and `/events/:slug` both call `GET /events/:slug`). Phases come from three dates plus the awards (`api/src/events/phase.js` `getPhase`, re-exported by `gate.js`): `draft` (`starts_at` empty or ahead) → `active` (until `ends_at`) → `claiming` (until `claim_ends_at`, «Выбрать игру до») → `delivering` (read-only page while `awards_fixed_at` is null or any award is still open; `open_awards` is loaded with the cached event) → `hidden`. `draft` and `hidden` answer 404; a visible event in the wrong phase answers `410 { error, phase }`. There is no status, publish or cancel: an event goes live by itself, so every admin save that sets `starts_at` runs `validateReadiness`. The Steam link is parsed by `steamProfileBodySchema` / `parseSteamProfileLink` in `helpers/validation.js` (`/id/` links are refused with a hint); `requirePhase` re-reads the event inside the transaction.

**Mechanics as plugins**: each mechanic is a folder `api/src/events/mechanics/<name>/` whose `index.js` exports the module (config schema + admin form + `editableAfterStart`, `pageState`, `onJoin`, `router`, `computeAwards`, admin resources/translations); `mechanics/index.js` is a registry of getters (avoids an import cycle) with `getMechanic(name)`. The only mechanic is `points` (`config.js`, `awards.js`, `service.js`, `router.js`, `admin.js`). A mechanic's play goes through the shell's `withPlayTx` (`api/src/events/play.js`), which keeps the lock order, the DB clock, the idempotency replay, the hard stop at `ends_at` and the eligibility check in one place. Rewards are part of the rules: `game_config.rewards`, each with exactly one of `min_points` / `top_rank`, a `title` and a `cap_minor` (currency `EVENT_CURRENCY = "EUR"`, `api/src/events/rewards.js`); there are no prize rows, no stock and no Steam price check. POST/PUT event routes share an in-memory limiter (100 per 10 min per user; guests are skipped; nothing stores an IP). Zod errors use the Russian `ruErrorMap` from `helpers/validation.js`.

## Admin Panel

`/admin` — double-protected: Nginx HTTP Basic Auth (`.htpasswd`) + AdminJS login (`ADMIN_EMAIL`, `ADMIN_PASSWORD_HASH`).

Generate htpasswd: `docker run --rm httpd:alpine htpasswd -nbB admin_username YOUR_PASSWORD > .htpasswd`

| Section | Capabilities |
|---------|-------------|
| Пользователи (Users) | View, edit, ban/unban (ban sets `is_deleted=2` on their content) |
| Вопли (Shouts) | View, soft-delete, restore; toggle `is_pinned` (one at a time) |
| Комменты (Comments) | View, soft-delete, restore |
| Медиа (Media) | Read-only |
| Объявления (Announcements) | Create (auto-soft-deletes previous), soft-delete |
| Настройки (Settings) | Edit key-value settings (e.g. `registration_open`) |
| События (Events, feature 014) | Create/edit (title, description, slug, `mechanic` — fixed after creation —, `frontend` select labelled with its mechanic, a mismatch is refused; dates entered and shown in Moscow time via `admin-date-msk.jsx` / `admin-msk-time.js`). After the start the slug and passed dates are frozen and dates cannot move into the past, except that an `ends_at` up to 5 minutes in the past is clamped to the DB clock (`STOP_NOW_TOLERANCE_MS`, "stop now"). «Настроить»: one descriptor-driven editor — the mechanic's rules with rewards as rows (only the keys in `editableAfterStart`, i.e. `top_list_size`, change after the start) and «Условия участия». «Очередь призов»: open awards by cap with the game and Steam profile links; check the Steam price before «Подарено», «Отклонить» when it is over the cap |
| Выданные призы (EventAward) | Only once awards are fixed. «Подарено» (needs a chosen game; any phase), «Отклонить» (reason; the user re-picks; only while `claiming`, otherwise refused with `REJECT_CLOSED`), «Аннулировать» (any open award; reason; notified; any phase), «Сменить профиль Steam» (same link forms as join; updates the participant's steamID64; 409 on one already in the event). Status filter has Russian labels. «Профиль Steam» and «Игра» open as links (`admin-external-link.jsx`, also in Участники) |
| Участники | Read-only; «Призы →» and «Ходы →» open the participant's awards and spins |
| Очки, Ходы (points mechanic) | Read-only `EventPointsScore` / `EventPointsSpin`; a spin shows its outcome label from the frozen rules |

Event admin code: `admin-event-resources.js` (resources, the Event before hook, `EVENT_TRANSLATIONS` — AdminJS v7 takes action and resource labels from `locale.translations`, not `label`), `admin-event-actions.js` (rules: `configureEvent`, `prepareEventSave`, `eventQueue`; handlers wrapped in `guarded`), the `admin-event-editor/queue/reason.jsx` components, and per-mechanic resources from `mechanics/<name>/admin.js`.

**Custom dashboard**: analytics with 1/7/30/90/all-time filters — key metrics, top creators bar chart, timeline charts for shouts/comments/likes/registrations.

**Setup**: skipped in test mode; non-fatal in dev (server continues without admin); fatal in production (exits code 1).

**Swagger UI** at `/api/docs` — dev only, blocked by nginx in production.

## SSE Real-Time Events

Single shared `EventSource` in `SSEContext.tsx`. All consumers subscribe via `subscribe(event, handler)`. `useSSE(listeners)` is a thin convenience wrapper. Heartbeat every 30s. Exponential backoff reconnect (1s→30s max).

**Authenticated only**: `GET /api/v1/events` is gated server-side by `getRealtimeUserId(req)` (in `auth.js`), which returns the user id only when the session has a user AND a Prisma `is_banned` lookup confirms the account exists and is active. Anonymous, banned, or deleted-account requests get `401 { error: "Unauthorized" }` **before** any `text/event-stream` headers, so the browser `EventSource` never establishes a stream. `addClient` only ever registers clients with a real `userId` — there are no anonymous/`null` clients. Each client entry also stores `sid`/`sessionStore`, and the 30s heartbeat first calls `reapInvalidClients()`, which re-loads each client's session via `sessionStore.get(sid)` and re-checks the account; connections whose session has signed out, expired, or been banned/deleted are closed and dropped within one cycle (so delivery stops authoritatively, not just when the client disconnects).

**Broadcast (all clients):**

| Event | Payload | Trigger |
|-------|---------|---------|
| `new_shout` | `{ shoutId, userId, shout }` (`shout` = feed shout DTO) | Shout created |
| `delete_shout` | `{ shoutId, userId }` | Shout soft-deleted while it still has live comments (stays as a placeholder) |
| `remove_shout` | `{ shoutId, userId }` | Shout soft-deleted with no live comments (disappears entirely) |
| `new_comment` | `{ shoutId, commentId, userId, comment, shout }` (`comment` = feed comment DTO; `shout` = shout summary, same shape as in `GET /comments`, `isDeleted` true and `content` empty for a soft-deleted shout) | Comment added |
| `delete_comment` | `{ shoutId, commentId, userId }` | Comment soft-deleted |
| `shout_like` | `{ shoutId, likes, userId }` | Shout like toggled |
| `comment_like` | `{ commentId, likes, userId }` | Comment like toggled |
| `poll_update` | `{ pollId, options: [{ id, votes }], totalVoters }` | Poll vote cast |
| `pin_shout` | `{ shoutId }` | Admin pins a shout |
| `unpin_shout` | `{ shoutId }` | Admin unpins a shout |
| `edit_shout` | `{ shoutId, content }` | Shout content edited by author |
| `edit_comment` | `{ shoutId, commentId, content, quote }` (`quote` = the edited comment as a reply-quote DTO, so replies quoting it can refresh) | Comment content edited by author |

**Targeted (`broadcastToUser`):**

| Event | Payload | Trigger |
|-------|---------|---------|
| `notification` | `{ id, type, actor, shoutId, commentId, isRead, timestamp, snippet, event? }` | @mention, reply, or an event award change (sent after commit by the event notifier) |

SSE real-time updates only apply to the `new` tab. Popular and announcements tabs load on demand.

## Notification System

**Types:** `mention` (user @mentioned in shout/comment), `reply` (comment on your shout not already a mention; OR sent to the author of a directly-quoted comment via `replyToId`), and the event types `event_award_pending`, `event_award_rejected`, `event_award_delivered`, `event_award_forfeited` (feature 014). Event notifications come from the system account «🛡️ Администрация» and carry `event: { title, path, reward_title, reason, can_choose }` (`path` is `"/<slug>"`, or null once the event is hidden; `can_choose` is true for an open award while `claiming`) (`eventNotificationPart` in `api/src/events/notify.js`, shared by SSE and `GET /notifications`). The row stores `payload` jsonb `{ event_award_id }` (plus `reason` for rejected/forfeited, kept as sent because a re-pick clears the award's reason), one Zod shape per type in `notificationPayloadSchemas`; there is no FK, awards are batch-loaded, and a missing award just drops the `event` part.

**Lifecycle:**
- Created in `routes/shouts.js` (mention in new shouts) and `routes/comments.js` (mention + reply).
- `helpers/mentions.js`: `extractMentionedUserIds(content, actorId)` parses `@[username:userId]` tokens; `buildSnippet(content, maxLen=60)` generates previews. Snippets are spoiler-aware: `||…||` → asterisks; `politics` tag → "ПОЛИТИКА"; `spoiler`/`nsfw` → "СПОЙЛЕР".
- Self-mentions excluded. Hard-deleted after 14 days by workers cleanup job.
- Frontend fetches on login (cursor-paginated, 14-day window, page 20). New arrive via SSE, prepended, deduplicated by `id`.
- Read marking: 800ms hover queues item; batch sent on dropdown close or 5s safety flush via `PATCH /notifications/read-batch`. Dropdown list frozen while open.
- **Browser tab indicator**: `(N) Вопли` title + Canvas API favicon red dot badge. Cleared when `unreadCount=0`.

**`NotificationsContext.tsx`** exposes: `sortedNotifications`, `unreadCount`, `hasMore`, `isLoadingMore`, `loadMore`, `markAsRead`, `markAllAsRead`, `flushReads`.

## Database

PostgreSQL 16. Managed via Prisma. `prisma migrate deploy` on Docker startup. All historical migrations squashed into a single `0001_init` baseline. Sessions stored in Redis.

**Migration / FK conventions**: IDs (UUIDs) are never updated in this project. Do not add `ON UPDATE CASCADE` to FK constraints — it will never fire and is dead boilerplate. Always use `ON UPDATE NO ACTION` (Prisma: `onUpdate: NoAction`) explicitly instead of relying on Prisma's default of `Cascade`.

### Models

**User** (`users`)
- `id` (UUID, PK), `username` (UNIQUE), `password_hash`, `avatar`, `email` (UNIQUE?), `is_banned` (0/1), `show_nsfw` (0/1), `show_politics` (0/1), `created_at`
- Relations: `receivedNotifications`, `sentNotifications`, `ignoredByMe`, `ignoredByOthers`, `socials`

**Shout** (`shouts`)
- `id` (UUID), `user_id`→users, `parent_id` (legacy, unused), `content`, `visibility_tag` (""|spoiler|nsfw|politics), `is_pinned` (0/1), `is_deleted` (0/1/2), `created_at`
- Optional one-to-one `poll` relation
- Media lives entirely in `ShoutMedia` (see below) — there is no `media_id`/`media_type`/`media_url`/`media_meta` column on this table (feature 006 migration removed them)
- Indices: `(parent_id, created_at)`, `(created_at)`

**Comment** (`comments`)
- `id`, `shout_id`→shouts, `user_id`→users, `content`, `reply_to`→comments? (self-referential "CommentReplies"; SET NULL on delete), `is_deleted`, `created_at`
- Media lives entirely in `CommentMedia` (see below), same as Shout
- Indices: `(shout_id, created_at)`, `(created_at)` (global `GET /comments` ordering), `(user_id)`

**Media** (`media`)
- `id`, `user_id`→users, `media_type` (image|youtube), `media_url` (relative path or video ID), `media_meta` (JSON), `created_at`
- `media_meta` JSON: `{w, h, size, mime, animated}`. Original-quality JPG/PNG additionally carry `{orig: "original.<ext>", uploaded_at, converted, orientation?}` until downgraded (see Original-Quality Uploads).

**ShoutMedia** (`shout_media`) / **CommentMedia** (`comment_media`) — feature 006
- Composite PK `(shout_id, position)` / `(comment_id, position)`, plus `media_id`→media, `@@unique([shout_id, media_id])`
- The **only** place a shout's/comment's attachment(s) live — a single image/video/YouTube/GIF is a one-row list here, a gallery is a 2–5-row list, position 0 is always the preview item. Written only by `helpers/attachments.js` — never insert into these tables from anywhere else.
- Cap of 5 images per gallery, and images/YouTube/GIF/video are mutually exclusive within one shout or comment, enforced server-side in `helpers/attachments.js` (frontend gates are a secondary guard only). Immutable once published — no endpoint adds/removes/reorders rows after creation.

**ShoutLike** (`shout_likes`) — composite PK `(shout_id, user_id)`, cascade deletes

**CommentLike** (`comment_likes`) — composite PK `(comment_id, user_id)`, cascade deletes

**Announcement** (`announcements`)
- `id`, `title` (VARCHAR 200, default ""), `content`, `is_deleted`, `created_at`
- Index: `(is_deleted, created_at)`. Single-active-record: new POST soft-deletes all previous.

**VerificationCode** (`verification_codes`)
- `id`, `email`, `code`, `purpose` (register|reset), `payload` (JSON?), `expires_at`, `used`, `attempts`, `created_at`
- Index: `(email, purpose, used)`

**Notification** (`notifications`)
- `id`, `user_id`→users (CASCADE, recipient), `actor_id`→users (CASCADE), `type` (mention|reply|event_award_*), `shout_id`→shouts (SET NULL on delete)?, `comment_id`→comments (SET NULL on delete)?, `payload` jsonb? (event types), `is_read`, `created_at`
- Index: `(user_id, is_read, created_at)` — efficient unread fetch
- Hard-deleted after 14 days

**Poll** (`polls`)
- `id`, `shout_id`→shouts (UNIQUE, CASCADE), `multi` (0=single-select, 1=multi-select)

**PollOption** (`poll_options`)
- `id`, `poll_id`→polls (CASCADE), `text` (max 144 chars), `votes`; index `(poll_id)`

**PollVote** (`poll_votes`)
- `id`, `option_id`→poll_options (CASCADE), `user_id` (no FK), `created_at`
- UNIQUE `(option_id, user_id)` — prevents duplicate votes; index `(user_id)`

**Setting** (`settings`) — `key` (PK), `value`; seeded on startup, editable via admin panel

**IgnoredUser** (`ignored_users`)
- `id`, `owner_user_id`→users (CASCADE), `target_user_id`→users (CASCADE), `created_at`, `updated_at`
- UNIQUE `(owner_user_id, target_user_id)`; max 3 per owner (enforced in route)

**Social** (`socials`)
- `id`, `user_id`→users (CASCADE), `type` (steam|playstation|xbox|battlenet|epicgames|retroachievements|exophase|backloggd|youtube|myshows|telegram|x|discord|boosty), `url`, `display_name` (default ""), `created_at`, `updated_at`
- UNIQUE `(user_id, type)` — one per platform per user; index `(user_id)`

**Events platform (feature 014)** — full model in `specs/014-events-platform/data-model.md`. All FKs are `Restrict` (nothing is hard-deleted).
- **Event** (`events`): `slug` (UNIQUE; reserved site paths and `admin*`/`workers*` prefixes refused), `mechanic` (enum `event_mechanic`: `points`), `frontend` (null → the mechanic's page, or a key of `api/src/events/frontends.js` `FRONTENDS` drawing this mechanic), dates `starts_at`, `ends_at`, `claim_ends_at` (no status — a row without a past `starts_at` is a draft); JSON `game_config` (the mechanic's rules, rewards and `top_list_size` 0..50 included; frozen at the start except `editableAfterStart`), `eligibility` (`registered_before` — strict `users.created_at <` — and `min_shouts` over non-deleted shouts); `awards_fixed_at` set by the phase job. Time zone is the constant `EVENT_TIMEZONE = "Europe/Moscow"` (`api/src/events/time.js`)
- **EventParticipant** (`event_participants`): UNIQUE `(event_id, user_id)` and `(event_id, steam_id)` (a P2002 on it becomes the 409); `steam_id` (steamID64; the profile URL is built from it), `joined_at`
- **EventAward** (`event_awards`): UNIQUE `(event_id, user_id)` (one award per participant); composite FK to the participant; `reward` (copy of the reward entry at fixing), `status` (pending_choice|chosen|rejected|delivered|forfeited; open = the first three), `choice` (`{ app_id, app_url }`), `reason`, `delivered_at`
- **EventPointsScore** (`event_points_scores`, points mechanic): single `id` key (AdminJS needs one) + UNIQUE `(event_id, user_id)`; `points`, `reached_points_at` (tie-break: earlier wins); created on join
- **EventPointsSpin** (`event_points_spins`, points mechanic): one spin; UNIQUE `(event_id, user_id, idempotency_key)`, `period_key` (DATE, the calendar day in MSK), `outcome_index`, `points`, `created_at` (DB clock). A score always equals the sum of its spins
- No audit log and no email outbox: event notifications are in-app only.
- The 014 migration also creates the system user «🛡️ Администрация» (`00000000-0000-4000-8000-000000000001`) and seeds the draft event `winter-sale-2026` (frontend `winter-wheel`, page `/winter-sale-2026`) with no dates; it goes live once an admin sets ready dates
- **SC-003 audit**: the SQL that lists over-allowance spins, spins at/after `ends_at` and scores that differ from the sum of their spins is in `specs/014-events-platform/quickstart.md` (scenario 7)

**Event concurrency**: advisory locks always in the order evfix (event) → evp (participant); the Steam uniqueness is the DB unique index, not a lock. A play (`withPlayTx`) and a join (`participation-service.js` `join`) hold evfix shared, award fixing holds it exclusive, so fixing waits for both in flight at `ends_at`. The clock is `clock_timestamp()` read after the locks, and the idempotency replay comes before the phase check, then participant and eligibility.

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `DATABASE_URL` | — | Prisma PostgreSQL URL (e.g. `postgresql://vopley:pass@postgres:5432/vopley`) |
| `TEST_DATABASE_URL` | — | PostgreSQL URL for test DB; required to run API tests |
| `POSTGRES_USER` | — | PostgreSQL username (used by postgres Docker service) |
| `POSTGRES_PASSWORD` | — | PostgreSQL password |
| `POSTGRES_DB` | — | PostgreSQL database name |
| `SESSION_SECRET` | `"dev-secret"` | Session cookie signing |
| `NODE_ENV` | `development` | Enables secure cookie in production |
| `MEDIA_PATH` | `/media` | Uploaded media directory (mounted read-write in api + worker) |
| `ORIGINAL_QUALITY_MAX_BYTES` | `10485760` (10MB) | Max size for original-quality JPG/PNG uploads; also the media upload limit |
| `ORIGINAL_QUALITY_WINDOW_HOURS` | `24` | Hours a JPG/PNG is served losslessly before auto-downgrade to WebP |
| `AVATAR_PATH` | `/data/avatars` | Uploaded avatar directory (separate from media) |
| `RESEND_API_KEY` | — | Resend key (API account emails only); if unset no email is sent: outside production the code is logged instead, in production an error is |
| `GIPHY_API_KEY` | — | Giphy key for the GIF picker (server-side only, never sent to the client) |
| `STEAM_API_KEY` | — | Optional Steam Web API key (steamcommunity.com/dev/apikey) for resolving Steam nicknames in events; without it only the public XML profile is used. Wired in the three compose files and `.env.example` |
| `EMAIL_FROM` | — | Sender address (e.g. `"Вопли <noreply@vopley.net>"`) |
| `ANNOUNCEMENTS_SECRET` | — | Required to post announcements |
| `ADMIN_EMAIL` | — | Admin panel login |
| `ADMIN_PASSWORD_HASH` | — | BCrypt hash. Generate: `node -e "import('bcryptjs').then(b=>b.default.hash('YOUR_PASSWORD',12).then(console.log))"` |
| `ADMIN_COOKIE_SECRET` | — | AdminJS session cookie (min 32 chars, required in production) |
| `REDIS_HOST` | `redis` | Redis host (used for sessions + BullMQ) |
| `REDIS_PORT` | `6379` | Redis port |
| `GRAFANA_LOKI_URL` / `GRAFANA_LOKI_USER` / `GRAFANA_LOKI_TOKEN` | — | Log shipping by the `alloy` service (droplets only); see [Logging](logging.md) |
| `WORKERS_PORT` | `3001` | Workers service port |
| `BULL_BOARD_BASE_PATH` | `/workers` | Bull Board UI path |

### Email domain whitelist (feature 007)

New emails may only enter the system if their domain is on a **static, in-code
allow-list**: `ALLOWED_EMAIL_DOMAINS` in `helpers/validation.js` (the single
source of truth — to change the permitted domains, edit that list and redeploy;
there is no env var). Enforced backend-first via `isAllowedEmailDomain()`,
called in `routes/auth.js` (`register/send-code`) and `routes/users.js`
(`email/send-code`) **before** any verification code is sent — so a disallowed
address never receives an email or creates a `VerificationCode`.

- **Allowed domains (18)**: `ya.ru`, `ukr.net`, `mail.ru`, `bk.ru`, `yandex.ru`,
  `yandex.com`, `rambler.ru`, `gmail.com`, `list.ru`, `inbox.ru`, `lenta.ru`,
  `icloud.com`, `outlook.com`, `hotmail.com`, `live.com`, `i.ua`, `meta.ua`,
  `yahoo.com`.
- **Matching**: case-insensitive, exact full-domain only — subdomains are not
  implied (`user@mail.gmail.com` and `user@gmail.com.evil.net` are rejected).
- **Gotcha**: the whitelist gates only emails *entering* the system
  (registration + email change). It never affects **login** of existing
  accounts — a user whose stored email is on a non-approved domain can still
  sign in. Rejection messages are Russian and deliberately do not disclose the
  list.

## Backend Code Conventions

- ES Modules (`"type": "module"`); `dotenv/config` only in `server.js`
- `app.js` exported; imported by `server.js` (prod) and test suite — no HTTP server or dotenv in tests
- Prisma for all DB access; Zod for input validation in `helpers/validation.js`
- Session auth (not JWT); sessions in Redis via `connect-redis`; test mode uses in-memory sessions; 30-day rolling sessions
- bcryptjs: 10 rounds (4 in tests for speed); all IDs via `crypto.randomUUID()`
- Rate limits: 20/min auth endpoints; 5/min forgot-password/send-code and email-change; 100/10min upload + shout-create (user falls back to IP)
- Sharp: auto-rotate, strip EXIF, generate WebP variants, atomic tmp→permanent move
- Animated GIFs: preserve `original.gif` + WebP thumbnail from first frame; `animated: true` in media DTO
- Original-Quality Uploads: JPG/PNG within the size limit also keep a lossless `original.<ext>` whose privacy metadata (EXIF/GPS/IPTC/XMP for JPEG; text/eXIf chunks for PNG) is stripped **losslessly** via a marker/chunk walk in `helpers/media.js` (`stripJpegMetadata`/`stripPngMetadata`) — NOT via Sharp (which re-encodes). `buildMedia()` serves `original.<ext>` as `full` (opened/lightbox view) while `media_meta.orig` is present and `converted !== true`, plus `orientation` so the stripped original renders upright; `thumb`/`url` (320/960 WebP) are unchanged, and `full` reverts to `1600.webp` after downgrade. Oversized (Russian message from `oversizedMessage()`) and corrupt uploads are rejected and store nothing (tmp dir discarded). A background sweep performs the 24h downgrade — see [Infrastructure](infra.md).
- Char limit: 400 effective chars; each newline costs 40 (`effectiveCharCount` helper)
- Edit window: 60s after creation (`EDIT_WINDOW_MS` in `helpers/validation.js`); enforced by backend timestamp check, mirrored on frontend with countdown
- Error responses: `{ error: "message" }`; graceful SIGTERM/SIGINT → Prisma disconnect
- Logging: structured JSON via `logger.js`, never `console.*`; rules and helpers in [Logging](logging.md). Silent in test mode
- Unused vars prefixed `_`
- Shared helper functions belong in `helpers/` (e.g. `helpers/common.js`) — never duplicate a function across route or helper files; if it's needed in more than one place, extract it first

## Architecture Notes (Backend)

- `app.js` imported by both `server.js` (prod) and test suite — separation allows integration tests without starting HTTP server or loading dotenv.
- Soft-delete: `is_deleted=1` (user-deleted), `is_deleted=2` (banned-user content).
- `visibility_tag` (`""`, `"spoiler"`, `"nsfw"`, `"politics"`) — mutually exclusive. Spoiler/NSFW require media attached: backend strips tag if no media.
- **@mentions**: serialized as `@[username:userId]` tokens. Character counting normalizes `@[name:id]` → `@name` before limit check.
- Mention notifications to mentioned users; reply notifications to shout author (unless commenter = author, or already received mention for that comment).
- Media in `media` table, attached via the ordered `ShoutMedia`/`CommentMedia` join tables (feature 006) — never a direct FK column on `shouts`/`comments`. Up to 5 images form a gallery, or a single YouTube/GIF/video attachment; never mixed. See ShoutMedia/CommentMedia under Models above.
- **Polls**: 2–7 options (max 144 chars each), single or multi-select (`multi` flag). One-time voting (400 on re-vote). Constants: `POLL_MAX_OPTIONS = 7`, `POLL_OPTION_MAX_LENGTH = 144`.
- **Pinned shouts**: one at a time (`is_pinned=1`), fetched separately and prepended to first page of "new" tab only. Admin-managed.
- **Ignored users**: max 3; filtered client-side via `IgnoredUsersContext`; fetched on login.
- Registration: 6-digit email code, 10min expiry, max 5 attempts. `registration_open=false` blocks both register endpoints.
- Announcements: single-active-record — new POST soft-deletes all existing active ones.
- Image uploads: Sharp → multiple WebP sizes. EXIF stripped. GIFs: `original.gif` preserved, WebP thumbnail from first frame, `animated: true` flag + `gif` URL in media DTO.
- Nginx CSP: embeds from YouTube (nocookie), Coub, Tenor, Steam; images from YouTube thumbnails, DiceBear, Imgur, Tenor, `pbs.fxtwitter.com`, `cdn.akamai.steamstatic.com`; connect-src: `api.fxtwitter.com`, Steam store.
