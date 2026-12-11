# Research: Winter Sale Wheel

**Feature**: `013-winter-sale-wheel` | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md)

Every Technical Context unknown is resolved below. Codebase facts were read from the repo on this date. Product facts (odds, tiers, dates) come from the design doc and are final.

## R1 — Moscow time and the "day" of a spin

- **Decision**: The server derives the Moscow calendar date with `Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Moscow' })` and stores it as a `DATE` column (`campaign_plays.day`). All event moments are stored as `timestamptz` and compared on the server.
- **Rationale**: Russia has had no daylight-saving changes since 2014, so Europe/Moscow is a fixed UTC+3. Even so, a named zone documents intent better than a hard-coded `+3`. A `DATE` column makes "one spin per day" a plain unique constraint.
- **Alternatives considered**: Storing UTC timestamps only and deriving the day in queries. Rejected because the uniqueness rule could then not be a database constraint. A client-sent date was also rejected: the spec forbids it (FR-001).

## R2 — Random source and weights

- **Decision**: Weights are integers in tenths of a percent (sum 1000): 291, 250, 180, 120, 80, 50, 20, 7, 2. A spin draws `crypto.randomInt(0, total)` and walks the cumulative weights. Weights never leave the server. The page shows percentages derived from them.
- **Rationale**: `crypto.randomInt` is unbiased and cryptographically secure (FR-010). Integer weights give exact published odds (29.1% etc.) with no float drift.
- **Alternatives considered**: `Math.random`, which is predictable and slightly biased. Commit-reveal "provably fair" seeds were rejected as overkill for ~35 players (marked optional in the design doc).

## R3 — Spin atomicity, one per day, no re-roll

- **Decision**: `POST /wheel/spin` runs one Prisma interactive transaction. It checks eligibility and the window, picks the outcome, inserts the `campaign_plays` row, and on the first spin also inserts the `campaign_participants` row with the Steam snapshot. Only after commit does it respond. A unique violation (`P2002`) on `(campaign_id, user_id, day)` maps to `409 already_spun`.
- **Rationale**: The database constraint is the source of truth under double clicks, tabs and parallel requests (FR-003). Committing before responding means cancelling cannot undo or repeat a spin (FR-011).
- **Alternatives considered**: An application-level "has spun today" check. It is racy and only safe as a UX fast path. Redis locks were rejected as an extra moving part with no benefit over the constraint.

## R4 — Eligibility check cost

- **Decision**: Every rule is checked on every spin, every claim action and every `GET /wheel` (FR-006): ban status (`users.is_banned`) and registration date come from the user's primary-key row; "≥1 non-deleted shout before 1 Dec" is one `findFirst` on `shouts` (`user_id`, `is_deleted = 0`, `created_at < account_cutoff_at`); the Steam link is required at the first spin, after which the snapshot is authoritative. The lock step applies the same check. A user who loses eligibility sees the reason on the page at once (FR-009) instead of discovering it at lock.
- **Rationale**: `shouts` has no `(user_id, created_at)` index, but with ~50 participants and a handful of calls per user per day the query cost is negligible, and correctness beats caching here.
- **Alternatives considered**: Storing the shout result at the first spin and re-checking only at lock. Rejected: it contradicts FR-006 and fails silently for the user. A new `shouts(user_id, created_at)` index was rejected as touching a large existing table for a 19-day event.

## R5 — Steam profile snapshot and "one claim per Steam profile"

- **Decision**: At the first spin, the server copies the user's Steam social URL into `campaign_participants.steam_url`. It also resolves a canonical key, `steam_key`: the `<steamID64>` element of the Steam profile XML (`?xml=1`), fetched by a new helper (the existing `resolveSteamDisplay` in `api/src/helpers/socials.js` parses `<steamID>`, which is the changeable persona name, and must not be reused for the key), or the normalized `/profiles/<id>` or lower-cased `/id/<name>` path if resolution fails. A unique constraint on `(campaign_id, steam_key)` enforces one participant per Steam account (FR-027).
- **Rationale**: `socials` rows are hard-deleted when a user removes a link, and they cascade-delete with the user, so the gift target must be a copy (FR-025). The same Steam account can be linked as `/id/name` or `/profiles/7656…`, so only the resolved steamID64 makes the uniqueness real.
- **Alternatives considered**: A foreign key to `socials.id`. Rejected because a deleted link would silently break or change the target. Uniqueness on the raw URL was rejected because aliases bypass it.

## R6 — Steam link changes during the event

- **Decision**: `routes/socials.js` (POST/PUT/DELETE for type `steam`) keeps saving the profile link as today. When the user is a participant of an active event and the new link differs from the snapshot, it also creates a `steam_link_change_requests` row. That alerts the admin, and the owner is emailed if an email is on file. The snapshot changes only when the admin approves the request.
- **Rationale**: The profile page keeps working, and gifting stays pinned to the snapshot (FR-026, FR-028).
- **Alternatives considered**: Blocking Steam link edits during the event. Rejected because it breaks a general profile feature for every user.

## R7 — Points, ranking, ties, leaderboard

- **Decision**: Points are `SUM(campaign_plays.points)` grouped by user, with no stored total (FR-014). The ranking orders by total descending, then by the `created_at` of the user's latest spin ascending: whoever reached the total first wins the tie (FR-019). The leaderboard (top 10, excluding banned users) is cached in process for 30 s (FR-029). It shows usernames only (the `users` table has no separate display name).
- **Rationale**: There are at most 17 rows per user and a few hundred per event, so aggregation is trivial. A user's total changes only when they spin, so the latest-spin time is exactly when they reached it.
- **Alternatives considered**: A materialized balance column. It is a second source of truth that can drift. The spec forbids editable points.

## R8 — Claim state machine, bans, grand prize

- **Decision**:
  - Stored claim statuses: `open` → `locked` → (`delivered` | `sent_back` | `forfeited`), and `sent_back` → `locked` when the user picks again.
  - "Game chosen" is `locked` with `steam_app_id` set.
  - "Voided by ban" is **derived**, not stored. Queries for the queue, lock and leaderboard exclude users with `is_banned`, so an unban before close restores everything (spec assumption) without rewriting rows.
  - One helper module owns all transitions and refuses anything else, including any change out of `delivered` (FR-022). `deliver` also refuses when the owner is banned, and the admin queue marks banned owners, so a void claim is never gifted.
  - Before lock, a claim's tier is not stored: it is computed from current points on every read, so crossing a milestone upgrades it automatically. The lock step writes `tier_id`.
  - Claim creation and edits stop at lock: after `locked_at`, `PUT /wheel/claim` only edits an existing `locked` claim (until the choice deadline) or a `sent_back` one (until the re-pick deadline); a user without a claim at lock cannot create one.
  - Grand prize: the lock step marks the top eligible claim `is_grand_prize = true` with cap 10000 cents. The admin action «Передать главный приз следующему» moves it to the next-ranked eligible claim and logs it; the former winner falls back to their own tier gift.
- **Rationale**: Deriving the ban effect matches soft-delete (§III) and the unban rule, with no write fan-out from the existing ban action in `admin.js`.
- **Alternatives considered**: Writing a `voided` status from the admin ban hook. That adds coupling to `admin.js` (fatal-error risk) and needs a reverse path on unban.

## R9 — Scheduled work: one idempotent "tick"

- **Decision**: A new BullMQ queue `campaign-tick` runs every 5 minutes (`upsertJobScheduler`, pattern `*/5 * * * *`). On each run it checks the event clock and performs whatever is due, idempotently:
  - **Lock**: when `now ≥ lock_at + 2 minutes` and `locked_at IS NULL`. The 2-minute grace lets any spin started just before midnight commit before points are summed. Fixes tiers and the grand prize, re-checks the shout rule, and creates pick-a-game notifications.
  - **Close**: when `now ≥ sale_ends_at` and `closed_at IS NULL`. Forfeits undelivered claims.
  - **Scheduled admin emails**: the daily digest and the three deadline summaries, each sent once thanks to `campaign_mail_log` unique `(campaign_id, kind, key)`.
  - **Timing-cluster detection**: same-minute spinners.

  Lock and close each run in one transaction, guarded by Prisma `updateMany({ where: { id, locked_at: null }, data: { locked_at: now } })` and proceeding only when `count === 1` (§IV: no raw SQL at runtime).
  - **Failure alert**: when the lock or close step exhausts its retries, one alert is sent, de-duplicated through `campaign_mail_log` (`fail_lock:once`, `fail_close:once`), so a persistent failure does not mail every 5 minutes.
- **Rationale**: One job that catches up after downtime is more robust than several exact-time one-shot jobs. A missed 00:00 run still locks at 00:05. Idempotency is structural (FR-042).
- **Alternatives considered**: Separate `wheel-lock` and `wheel-close` one-shot delayed jobs. A worker restart at the wrong minute loses them, and extra queues add wiring. Cron entries at exact times were rejected because they don't retry missed windows.

## R10 — Notifications from the wheel

- **Decision**:
  - **Migration**: `notifications.actor_id` becomes nullable (relax only).
  - **New types**: `campaign_claim_delivered`, `campaign_claim_sent_back`, `campaign_claim_pick_game`, with `actor_id = NULL`.
  - **API**: `routes/notifications.js` returns `actor: null` for these.
  - **Web**: `NotificationDropdown` renders them as system notices linking to `/wheel`.
  - **Delivery**: API-originated ones (deliver, send back) are pushed live with `broadcastToUser`. Worker-originated ones (pick-a-game at lock) appear on the next notifications fetch, because SSE clients live in the API process.
- **Rationale**: The admin is an AdminJS login (`ADMIN_EMAIL` / `ADMIN_PASSWORD_HASH`), not a Vopley user, so there is no honest actor. A fake "system" user would appear in search and counts.
- **Alternatives considered**: Using the recipient as their own actor, which misleads the UI. A Redis pub/sub bridge from workers to API SSE was rejected because no such bridge exists today and lock reminders are not time-critical.

## R11 — Email: admin alerts and user emails

- **Decision**:
  - **Address**: a new env var `CAMPAIGN_ALERT_EMAIL` (production value `admin@vopley.net`). The existing `ADMIN_EMAIL` is the AdminJS login and must not be overloaded.
  - **API**: `api/src/email.js` gains `sendCampaignAdminAlert(kind, payload)` and `sendCampaignUserEmail(to, kind, payload)`.
  - **Workers**: gain the `resend` dependency and `workers/src/helpers/wheel-mail.ts` with the same subject format.
  - **Format**: every message has the subject prefix «[Колесо]», a Russian body, and a link to the AdminJS record.
  - **Failures**: unset key or address means log only (matches `email.js` today). Sends are fire-and-forget after commit, failures are logged, and nothing retries in a loop (FR-041).
- **Rationale**: The project already uses Resend. Workers must send the digest and deadline mails because they own the clock.
- **Alternatives considered**: Reusing `ADMIN_EMAIL` (couples login identity to a mailbox). Routing worker emails through an API endpoint adds an internal HTTP surface.

## R12 — EUR price check

- **Decision**: A helper fetches `https://store.steampowered.com/api/appdetails?appids=<id>&cc=de&filters=price_overview`. `cc=de` gives EUR pricing. The URL is built from the numeric app ID parsed from the validated store link. The admin "Проверить цену" action stores `price_cents`, `price_currency` and `price_checked_at` on the claim and flags `price_cents > cap`. The existing `/api/v1/steam/app/:appId` proxy is untouched, since it has no `cc` and serves the embed UI.
- **Rationale**: The user's URL is never fetched, so there is no SSRF (FR-033). Prices change during the sale, so the check is on demand and timestamped.
- **Alternatives considered**: Scraping the store page, which is fragile. Fetching at claim time only was rejected because the price can change before gifting.

## R13 — Admin UI (AdminJS)

- **Decision**:
  - **Resources**: `Campaign`, `CampaignOutcome` and `CampaignTier` are editable only while `now < play_starts_at`. Each `isAccessible` checks the event; after start they are read-only.
  - **Claims**: `CampaignClaim` has record actions «Проверить цену», «Профиль проверен», «Вручено», «Вернуть (причина)» and «Передать главный приз следующему», plus a default list filter of locked claims sorted by tier.
  - **Approvals**: `SteamLinkChangeRequest` has approve and reject actions. `CampaignFlag` has a resolve action.
  - **Read-only**: `CampaignAuditLog` and `CampaignPlay`, with no edit or delete.
  - **Overview**: a custom AdminJS page «Колесо», a JSX component like `admin-dashboard.jsx`, shows players, spins today, users per tier, expected cost so far, jackpots, and open approvals.
  - **Error handling**: every custom handler wraps its body in try/catch and returns an AdminJS notice. An uncaught error is fatal in production.
- **Rationale**: This reuses the existing admin stack and its auth, and honours the "admin fatality" quality gate.
- **Alternatives considered**: A separate admin SPA page, which would duplicate auth and UI.

## R14 — Timing clusters (IP storage dropped)

- **Decision (amended after review, 2026-12-02)**: no IP addresses are stored (GDPR). Locally they were also meaningless, since the API sees the proxy's address unless nginx forwarding is configured. The tick job flags user pairs whose plays fall in the same Moscow minute on 5 or more days (`campaign_flags`, `kind = 'timing'`) and alerts once per pair. Flags never block anyone (FR-037).
- **Rationale**: the admin reviews every winner before gifting, and the registration cutoff and one-Steam-account-per-campaign rule cover alt accounts. IP data added legal weight for little benefit.
- **Alternatives considered**: storing IPs, which was rejected in review on GDPR grounds; device fingerprinting, rejected for privacy cost.

## R15 — Starting data

- **Decision**: The migration seeds the 2026 event row, 9 outcomes and 3 tiers with raw SQL `INSERT`. This is allowed by §IV for migrations. The admin can still edit them until 17 Dec.
- **Rationale**: Every environment, including tests, starts with the agreed odds and the agreed dates, and nobody types a chance by hand.
- **Alternatives considered**: A seed script, which is easy to forget in production. Manual admin entry is error-prone for agreed numbers.

## R16 — Web client

- **Decision**:
  - **Route**: `/wheel` is added to `web/hooks/useRoute.ts`. Guests are redirected to login, and the header link shows only when `GET /api/v1/wheel` reports an active event for the logged-in user.
  - **Components**: `WheelPage`, `WheelSpinner` (CSS transform rotation to the returned outcome), `WheelProgress`, `WheelClaimForm`, `WheelLeaderboard`, `WheelHistory`.
  - **Jackpot toast**: `campaign_jackpot` is added to `ALL_EVENTS` in `SSEContext.tsx`. The site has no global toast (the only one is local to `ProfileSocials.tsx`), so a new `JackpotToast` component, mounted inside `SSEProvider` in `App.tsx`, subscribes through the SSE context's `subscribe` and renders its own toast «Игрок {username} сорвал джекпот!». No new provider, so the provider order is unchanged.
  - **After the sale**: `GET /wheel` keeps returning the event read-only (phase `closed`) for 14 days after `sale_ends_at`, so delivered notifications that link to `/wheel` still show the claim.
  - **Copy**: Russian, with a plural helper for «очко/очка/очков».
  - **Spin**: not optimistic. Principle V applies to designated optimistic mutations, and the spec explicitly makes the spin server-first (FR-016).
- **Rationale**: This follows existing routing and the SSE provider order.
- **Alternatives considered**: A canvas wheel library. A CSS rotation of an SVG wheel is enough and adds no dependency.

## R14 — Per-event limits are settings, not unique indexes

- **Decision**: Spins per day, claims per player and accounts per Steam account are columns on `campaigns` (`plays_per_day`, `claims_per_user`, `accounts_per_steam`, default 1). The API counts and inserts in one transaction that first takes Postgres advisory locks on the player and, for a first spin, the Steam account (`api/src/helpers/campaign-locks.js`). This supersedes the unique-index part of R3: a refused spin is now a count check, not a mapped `P2002`.
- **Rationale**: A unique index fixes the limit at 1, so a future event with another limit would need a migration. Locks keep the limit exact under double clicks and parallel requests, and requests for different players never wait on each other.
- **Alternatives considered**: Serializable transactions with retries. Rejected after a live burst test: Postgres also aborts unrelated players' spins as conflicts, and 7 of 20 simultaneous first spins failed after retries. Keeping the unique indexes was rejected because the limits must be changeable per event.
