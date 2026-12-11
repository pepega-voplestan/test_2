---

description: "Task list for the Winter Sale Wheel («Зимнее колесо»)"
---

# Tasks: Winter Sale Wheel («Зимнее колесо»)

**Input**: Design documents from `/specs/013-winter-sale-wheel/`

**Prerequisites**: plan.md, spec.md, research.md (R1–R16), data-model.md, contracts/campaigns-api.md, contracts/admin-and-jobs.md, quickstart.md

**Tests**: Included. The plan and quickstart require them, and so does the constitution: "Admin changes MUST be tested before deployment" and "rate-limit endpoints MUST be tested in both auth states". Within a story, write the tests first and confirm they fail.

**Organization**: Tasks are grouped by user story (spec.md US1–US6) so each story can be built and tested on its own.

## Format: `[ID] [P?] [Story] Description`

- **[P]**: Can run in parallel (different files, no dependency on an incomplete task)
- **[Story]**: US1–US6 from spec.md
- Paths are repo-relative, following the plan's structure (`api/`, `workers/`, `web/`)

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: Configuration and dependencies the feature needs before any code.

- [X] T001 Add `CAMPAIGN_ALERT_EMAIL` (comment: admin alert inbox; production value `admin@vopley.net`; distinct from the AdminJS login `ADMIN_EMAIL`) to `.env.example`, and pass it to the `api` service in `docker-compose.yml`, `docker-compose.dev.yml` and `docker-compose.local.yml`
- [X] T002 [P] Pass `RESEND_API_KEY` and `CAMPAIGN_ALERT_EMAIL` to the `workers` service in `docker-compose.yml`, `docker-compose.dev.yml` and `docker-compose.local.yml`
- [X] T003 [P] Add the `resend` dependency (same major version as `api/package.json`) to `workers/package.json` and install it

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: Schema, migration, and the shared helpers every story uses. ⚠️ No user-story work starts until this phase is complete.

- [X] T004 Add Prisma models `Campaign`, `CampaignOutcome`, `CampaignTier`, `CampaignParticipant`, `CampaignPlay`, `CampaignClaim`, `SteamLinkChangeRequest`, `CampaignFlag`, `CampaignAuditLog` and `CampaignMailLog` to `api/prisma/schema.prisma`, exactly as in data-model.md:
  - `@@map` table names, plus uniques `(campaign_id,user_id,day)`, `(campaign_id,user_id)` on participants and claims, `(campaign_id,steam_key)`, `(campaign_id,kind,key)` on flags and mail log, and `(campaign_id,position)` / `(campaign_id,threshold)`
  - Index `(campaign_id,user_id)` on spins
  - User FKs with `onDelete: Restrict`
  - Add back-relations on `User`, and make `Notification.actor_id` / `actor` optional
- [X] T005 Generate the migration `api/prisma/migrations/<timestamp>_add_winter_wheel/migration.sql` with `prisma migrate dev --create-only`, then append raw SQL `INSERT`s seeding:
  - **Event** `winter-2026`: dates as UTC equivalents of the MSK times in data-model.md; `grand_prize_cap_cents=10000`; `gifting_steam_url` left empty for the admin
  - **9 outcomes** (`points`/`weight`/`label`/`is_jackpot`): 10/291/+10, 20/250/+20, 30/180/+30, 50/120/+50, 75/80/+75, 100/50/+100, 200/20/+200, 500/7/«Джекпот»/true, 1000/2/«Суперджекпот»/true
  - **3 tiers**: 300/500/«Игра из списка желаемого до 5 €», 500/1500/«… до 15 €», 1100/3000/«… до 30 €»

  Confirm the migration relaxes only `notifications.actor_id` among existing tables. Set `PRISMA_USER_CONSENT_FOR_DANGEROUS_AI_ACTION` if a reset is needed locally.
- [X] T006 Run `npx prisma generate` in `api/` and `workers/`, then confirm `api/tests/setup.js` applies the new migration to the test database
- [X] T007 [P] Create `api/src/helpers/campaigns.js` with the core helpers:
  - `moscowDay(date)`: `Intl` `Europe/Moscow` → `YYYY-MM-DD` (R1)
  - `getActiveCampaign(prisma)`: the event with the latest `play_starts_at` among those upcoming within 14 days, running, or closed less than 14 days ago, plus a `phase` derived from `now`: before / spinning / locked / closed (closed = read-only)
  - `outcomeAt(outcomes, n)`: the pure lookup of the outcome for a drawn integer `n` over cumulative integer weights, and `pickOutcome(outcomes)` = `outcomeAt(outcomes, crypto.randomInt(0, total))` (R2)
  - `pointsByUser(prisma, eventId, userIds?)`: Prisma `groupBy` sum
  - `rankParticipants(prisma, eventId)`: points desc, then latest-spin `created_at` asc, excluding banned users (R7)
  - `currentTier(points, tiers)`
- [X] T008 [P] Create `api/src/helpers/campaign-eligibility.js`. `checkEligibility(prisma, user, event, participant?)` returns `{ eligible: true }` or `{ eligible: false, reason }`, using the reasons `banned`, `registered_after_cutoff`, `no_shout_before_cutoff`, `no_steam_link` and `steam_account_taken`:
  - Ban (`users.is_banned`) and the registration date are checked on every call.
  - The shout rule (≥1 shout with `is_deleted=0` and `created_at < account_cutoff_at`) is evaluated on every call too, with one `findFirst` (R4). It is called from every spin, every claim action and every `GET /wheel` (FR-006).
- [X] T009 [P] Create `api/src/helpers/steam-key.js`. `resolveSteamKey(url)` fetches the profile XML (`<profile URL>/?xml=1`, 5 s timeout) and returns the **`<steamID64>`** element. Do **not** reuse `resolveSteamDisplay` from `api/src/helpers/socials.js`: it parses `<steamID>`, the changeable persona name. If the lookup fails, fall back to the normalized `/profiles/<id>` or lower-cased `/id/<name>` path (R5). Unit tests in `api/tests/unit/steam-key.test.js` (mock `fetch`): an `/id/x` link and the matching `/profiles/765…` link give the same key; a persona name is never returned.
- [X] T010 [P] Create `api/src/helpers/campaign-claims.js`, the single claim state-machine authority (FR-022):
  - `transition(tx, claim, action, ctx)` allows only open→locked, locked→delivered, locked→sent_back, sent_back→locked, and {open, locked, sent_back}→forfeited. Anything else throws `IllegalClaimTransition`.
  - `deliver` requires `steam_app_id`, plus `profile_checked_at` when the tier cap is 3000 or `is_grand_prize`, and refuses when the owner is banned (the claim is void while the ban lasts).
  - `canEditGame(claim, event, now)` follows the deadline rules in data-model.md: no claim creation and no `open` edits after `locked_at`; `locked` edits until `choice_deadline_at`; `sent_back` edits until `repick_deadline_at`.
  - `tierFor(points, tiers)` is used for unlocked claims, so before lock the tier always follows current points.
- [X] T011 [P] Create `api/src/helpers/campaign-audit.js`. `audit(tx, { eventId, actor, action, targetType, targetId, details })` appends to `campaign_audit_log`.
- [X] T012 [P] Extend `api/src/email.js` with `sendCampaignAdminAlert(kind, { subject, lines, adminPath })` and `sendCampaignUserEmail(to, kind, payload)`:
  - Subjects start with «[Колесо] ». The body is Russian with a link to the AdminJS record.
  - Sends go to `CAMPAIGN_ALERT_EMAIL`. Without a key or address, the message is only logged.
  - Both functions never throw: they catch and log (FR-041).
- [X] T013 [P] Create `workers/src/helpers/wheel-mail.ts`, the same admin-alert sender and subject format for workers, using `resend` and `CAMPAIGN_ALERT_EMAIL`, logging and never throwing
- [X] T014 Make the notifications API handle a null actor: in `api/src/routes/notifications.js`, return `actor: null` when `actor_id` is null instead of dereferencing `n.actor`
- [X] T015 [P] In `web/types.ts`, make the notification `actor` nullable and add the wheel DTO types (`WheelState`, `WheelSegmentDTO`, `WheelTierDTO`, `WheelClaimDTO`, `WheelSpinResult`) matching contracts/campaigns-api.md. Fix any TypeScript errors in `web/components/NotificationDropdown.tsx` caused by the nullable actor.
- [X] T016 [P] Add a Russian plural helper `pluralPoints(n)` returning «очко/очка/очков» to `web/utils/plural.ts`, with unit tests in `web/tests/unit/wheelPlural.test.ts` covering 1, 2, 5, 11, 21, 22, 25, 111 and 1100
- [X] T017 Add unit tests in `api/tests/unit/wheel-helpers.test.js`:
  - `moscowDay` at 20:59:59Z and 21:00:00Z
  - `pickOutcome` boundaries using a stubbed draw position. Pass the drawn integer into a pure `outcomeAt(outcomes, n)`; do not mock crypto in production code (§VI).
  - `currentTier` at 299, 300, 499, 500, 1099 and 1100
  - Every legal and illegal transition in `wheel-claims.js`, including `deliver` refused for a banned owner
  - The seeded outcome weights sum to 1000 and the derived percentages match FR-012
- [X] T018 Add a wheel fixture factory `createWheelFixture({ eligibleUsers, spins })` to `api/tests/fixtures/index.js`. It does **not** create a second event: it shifts the dates of the migration-seeded `winter-2026` row relative to now (and restores them per test file), and seeds users with `created_at` before the cutoff, a shout before the cutoff and a Steam social, so integration tests never depend on the real calendar.

**Checkpoint**: Schema migrated and seeded; helpers and their tests pass. User stories can start.

---

## Phase 3: User Story 1 — Daily spin and progress (Priority: P1) 🎯 MVP

**Goal**: An eligible user spins once per Moscow day and sees the points land on a three-milestone bar.

**Independent Test**: With a fixture event in the spinning phase, spin once (200, points recorded, appears in history). A second spin the same day gets 409. A cancelled request still records exactly one spin.

### Tests for User Story 1

- [X] T019 [P] [US1] Integration tests in `api/tests/integration/wheel.test.js` for `POST /api/v1/wheel/spin`:
  - 401 for guests
  - 200 response shape per contracts/campaigns-api.md, with the points equal to a seeded outcome's
  - Two parallel spins give exactly one 200 and one 409 `already_spun` with `nextSpinAt`
  - 423 `window_closed` before the start and after `play_ends_at`
  - The first spin creates a `campaign_participants` row with `steam_url` and `steam_key`
  - Spins on consecutive `day`s accumulate
- [X] T020 [P] [US1] Integration tests in `api/tests/integration/wheel.test.js` for `GET /api/v1/wheel`:
  - 401 for guests
  - `outcomes[].chancePercent` derived (291 → 29.1) with no raw weights in the payload
  - `me.points`, `spunToday`, `nextSpinAt`, `currentTier`, `nextTier.pointsAway` and `history` correct after seeded spins
  - `{ event: null }` when the seeded event is shifted more than 14 days into the future or more than 14 days past its close; a recently closed event is returned read-only with `phase: "closed"`

### Implementation for User Story 1

- [X] T021 [US1] Create `api/src/routes/campaigns.js` with `GET /wheel` (requireAuth), which builds the page state from `getActiveCampaign`, the outcomes with derived percentages, the tiers, `checkEligibility`, the user's points, history and tiers. Leave the claim and leaderboard fields as `null` / `[]` for now.
- [X] T022 [US1] Implement `POST /wheel/spin` in `api/src/routes/campaigns.js` (R3):
  - Use one `prisma.$transaction`: check the phase (423), check eligibility (403 `not_eligible` + reason), pick the outcome, insert `campaign_plays` **first** (`day` = `moscowDay(now)`, `ip` = `req.ip`) so that parallel first spins collide on the per-day unique and get 409, and only then insert the participant on the first spin with `steam_url` from the user's Steam social and `steam_key` from `resolveSteamKey`. Resolve the key before the transaction, and do no network work inside it.
  - Map `P2002` on the spin unique to 409 `already_spun`.
  - Respond only after commit, including `unlockedTier` when this spin crossed a threshold.
- [X] T023 [US1] Mount `campaignsRouter` in `api/src/routes/index.js`. Add a `perUserKey` rate limiter (same settings as `postLimiter`, Russian message «Слишком много запросов. Подождите немного») for `/api/v1/wheel/spin` and `/api/v1/wheel/claim` in `api/src/app.js`.
- [X] T024 [P] [US1] Create `web/components/WheelSpinner.tsx`, an SVG wheel drawn from `outcomes`. Each slice's angle is proportional to `chancePercent`, so jackpot slices are thin (FR-013). On press, start a CSS rotation, then settle on `outcomePosition` from the response. On error, stop and show a Russian message (FR-016). The spin is not optimistic.
- [X] T025 [P] [US1] Create `web/components/WheelProgress.tsx`, a progress bar with three milestone markers, the current points (using `pluralPoints`) and «до следующего подарка N очков». Add unit tests for the progress maths in `web/tests/unit/wheelProgress.test.ts`.
- [X] T026 [P] [US1] Create `web/components/WheelHistory.tsx`, a per-user spin list (date, label, points) and the published odds table «Шансы выпадения»
- [X] T027 [US1] Create `web/components/WheelPage.tsx`:
  - Fetch `GET /api/v1/wheel` and compose the spinner, progress and history.
  - Disable the spin button when `spunToday` and show «Следующее вращение — завтра в 00:00 МСК».
  - Refetch the state after each spin.
- [X] T028 [US1] Add the `/wheel` route to `web/hooks/useRoute.ts` and render `WheelPage` from `web/App.tsx`

**Checkpoint**: The daily spin works end to end and is testable on its own (the MVP).

---

## Phase 4: User Story 4 — Eligibility and abuse protection (Priority: P1)

**Goal**: Only genuine pre-existing members can take part. Results cannot be forced or repeated, and gifts cannot be redirected to another Steam account.

**Independent Test**: A guest, a banned account, an account registered after the cutoff, one without a shout before the cutoff, and one without a Steam link are all refused with the right reason. A second account with the same steamID64 gets `steam_account_taken`. Editing the Steam link after the first spin creates a pending request, and the gift target does not change.

### Tests for User Story 4

- [X] T029 [P] [US4] Integration tests in `api/tests/integration/wheel.test.js` for eligibility:
  - Each of `banned`, `registered_after_cutoff`, `no_shout_before_cutoff` (including a shout that exists but has `is_deleted=1`) and `no_steam_link` gives 403 with the correct `reason`.
  - A user banned after their first spin is refused on the next spin.
  - A second participant whose Steam link is an `/id/` alias of an existing `/profiles/` steamID64 gets 403 `steam_account_taken`.
- [X] T030 [P] [US4] Integration tests in `api/tests/integration/socials.test.js`:
  - Changing or deleting the `steam` social as a participant during an open event creates a `steam_link_change_requests` row (pending, with old and new URL) and leaves `campaign_participants.steam_url` unchanged.
  - A non-participant change creates no request.
  - The admin alert and user email functions are called. Spy on the email module and assert no throw when they fail.
- [X] T031 [P] [US4] Integration test in `api/tests/integration/wheel.test.js`: two participants spinning from the same `ip` create exactly one `campaign_flags(kind='ip')` row and one admin alert, and neither spin is blocked

### Implementation for User Story 4

- [X] T032 [US4] Map the `P2002` unique violation on `(campaign_id, steam_key)` during participant creation to 403 `steam_account_taken` in `api/src/routes/campaigns.js`
- [X] T033 [US4] Add the steam-change hook to `api/src/routes/socials.js` (POST, PUT and DELETE for `type=steam`), placed after the existing save:
  - If the user has a `campaign_participants` row in an event with `closed_at IS NULL`, and the new URL (or null) differs from the snapshot, create a pending `SteamLinkChangeRequest`.
  - Fire-and-forget `sendCampaignAdminAlert('steam_change', …)`, and `sendCampaignUserEmail` when `users.email` is set.
  - The socials response stays unchanged.
- [X] T034 [US4] Add IP flagging to `api/src/routes/campaigns.js`: after a committed spin, if another participant has a spin with the same `ip` in this event, `upsert` `campaign_flags(kind='ip', key=ip, user_ids)`. On creation, alert the admin with «[Колесо] Общий IP: N аккаунтов». Never block the spin.
- [X] T035 [US4] Add timing-cluster detection in `workers/src/jobs/campaign-tick.ts` (created here if absent; full wiring in T047): during the spinning phase, find user pairs whose spins share the same Moscow minute on ≥5 days, create `campaign_flags(kind='timing', key='<idA>:<idB>')` once, and alert via `wheel-mail.ts`. Add tests to `workers/tests/campaign-tick.test.ts`.
- [X] T036 [US4] Render the ineligibility notice in `web/components/WheelPage.tsx`, with Russian text per reason (e.g. «Участвуют аккаунты, зарегистрированные до 1 декабря 2026 года», «Добавьте ссылку на Steam в профиль»). Show the official gifting Steam profile and «мы никогда не просим пароль или оплату» (FR-031). For guests, redirect `/wheel` to login. When `phase` is `closed`, show the page read-only with the user's final claim status and no spin button.
- [X] T037 [US4] Show the header link in `web/components/Header.tsx` only for logged-in users when `GET /api/v1/wheel` returns a non-null event. Cache the response in the page or a small hook; no guest request.

**Checkpoint**: The spin path is protected. US1 and US4 together are launch-safe for spinning.

---

## Phase 5: User Story 2 — Claim a gift and receive it (Priority: P1)

**Goal**: Users who reach a milestone name a Steam game. Tiers lock on 3 Jan, the admin gifts the game, and the user is notified. Unsent claims are forfeited at sale end.

**Independent Test**: Seed a user at 520 points, PUT a store URL (saved and canonicalized), run lock (claim `locked` at the 15 € tier), deliver via the claim helper (user notified), then run close: delivered claims stay delivered and others become forfeited.

### Tests for User Story 2

- [X] T038 [P] [US2] Integration tests in `api/tests/integration/wheel.test.js` for `PUT /api/v1/wheel/claim`:
  - 401 for guests
  - 400 `invalid_store_url` for a non-https URL, a wrong host (`store.steampowered.com.evil.com`), a non-`/app/` path and a non-numeric id
  - 409 `no_tier` below 300 points
  - 200 canonicalizes to `https://store.steampowered.com/app/<id>/`
  - Edits allowed while `open` before the lock; 423 `deadline_passed` for creating a claim or editing an `open` one after the lock, for `locked` after the choice deadline, and for `sent_back` after the re-pick deadline
  - Before lock, `GET /wheel` shows `tierCapEur` following current points: a user with an `open` claim at 450 points shows 5 €, and after a spin to 520 shows 15 €
  - `sent_back` → `locked` on re-pick
  - The user email is sent when an email is set
- [X] T039 [P] [US2] Worker tests in `workers/tests/campaign-tick.test.ts` for lock and close:
  - Lock creates or updates claims to `locked` with the correct tier for every eligible participant at or above 300 points, and none below.
  - Banned users and users whose qualifying shout was deleted are excluded.
  - `steam_url` is copied from the participant.
  - `campaign_claim_pick_game` notifications (null actor) go only to claims without a game.
  - The lock does not run before `lock_at + 2 minutes` (a spin committed at 00:00:30 is counted).
  - Running the lock twice gives an identical state and no duplicate notifications.
  - Close forfeits `open`, `locked` and `sent_back` claims, keeps `delivered`, and a second run is a no-op.
- [X] T040 [P] [US2] Integration test in `api/tests/integration/notifications.test.js`: `GET /api/v1/notifications` returns wheel types with `actor: null` and does not crash

### Implementation for User Story 2

- [X] T041 [US2] Add `wheelClaimSchema` to `api/src/helpers/validation.js`: Zod URL, `https`, host exactly `store.steampowered.com`, path `^/app/(\d{1,10})(/.*)?$`, transformed to `{ steamAppId, steamAppUrl }`
- [X] T042 [US2] Implement `PUT /wheel/claim` in `api/src/routes/campaigns.js`. Validate with `wheelClaimSchema` and check eligibility. Require at least 300 points (409). Create the `open` claim if missing. Enforce `canEditGame` (423). Use `wheel-claims.js` for `sent_back` → `locked`. Then send the user email (fire-and-forget) and, on 3–4 Jan for re-picks, the admin alert.
- [X] T043 [US2] Fill `claim` in `GET /wheel` in `api/src/routes/campaigns.js` (status, `isGrandPrize`, `tierCapEur` or the grand-prize cap, `steamAppUrl`, `reason`, `canEditGame`) per contracts/campaigns-api.md
- [X] T044 [P] [US2] Create `web/components/WheelClaimForm.tsx`:
  - Show «Вы открыли подарок до N €» on unlock.
  - Show the store-URL input with a client-side guard that mirrors the Zod rule (secondary guard, §IV).
  - Show status messages for open, locked, sent back (with reason), delivered and forfeited, and disable editing when `canEditGame` is false.
  - Add a unit test for the client URL guard in `web/tests/unit/wheelClaimUrl.test.ts`.
- [X] T045 [US2] Integrate `WheelClaimForm` into `web/components/WheelPage.tsx`. Show the unlock announcement when the spin response has `unlockedTier`.
- [X] T046 [US2] Render the wheel notification types in `web/components/NotificationDropdown.tsx` as system notices with no avatar or actor name, using the Russian copy from contracts/campaigns-api.md. Clicking one navigates to `/wheel`.
- [X] T047 [US2] Create `workers/src/jobs/campaign-tick.ts` with the lock and close steps (R9):
  - The lock runs when `now ≥ lock_at + 2 minutes`, in one transaction guarded by Prisma `updateMany({ where: { id, locked_at: null }, data: { locked_at: now } })`, proceeding only when `count === 1` (no raw SQL at runtime, §IV). It re-checks the shout rule, upserts `locked` claims at the highest tier with `steam_url`, creates `campaign_claim_pick_game` notifications (null actor) for claims without a game, and writes an audit entry with actor `system:campaign-tick`.
  - The close uses the same `updateMany` guard on `closed_at` and forfeits non-final claims.
  - Mirror the claim rules from data-model.md in TypeScript. Note in a comment that `api/src/helpers/campaign-claims.js` is the authority.
- [X] T048 [US2] Register the `campaign-tick` queue in `workers/src/queues.ts` (attempts 3, exponential backoff), the scheduler entry `*/5 * * * *` in `workers/src/scheduler.ts`, and the processor in `workers/src/index.ts`

**Checkpoint**: The full gift loop works without the admin UI; delivery can be tested via the claim helper.

---

## Phase 6: User Story 3 — Admin gifting queue and approvals (Priority: P1)

**Goal**: The admin processes the queue (price check, profile check, deliver, send back), handles approvals, and sees an overview. Settings lock at the start.

**Independent Test**: With locked claims at all tiers, the queue lists them highest tier first. Deliver is refused on a 30 € claim until the profile is checked, every action writes the audit log, a delivered claim cannot be moved, and outcome edits are refused after the start.

### Tests for User Story 3

- [X] T049 [P] [US3] Integration tests in `api/tests/integration/wheel-admin.test.js` that call the action handlers exported from `api/src/admin.js` (or a `api/src/admin-campaign-actions.js` module they delegate to):
  - «Вручено» requires a game, plus `profile_checked_at` for the 30 € tier and the grand prize, and is refused for a banned owner.
  - «Вручено» and «Вернуть» notify the user with a null actor, and «Вернуть» requires a reason.
  - A delivered claim is final.
  - Every action writes `campaign_audit_log` with the admin email.
  - Every handler returns a notice instead of throwing when Prisma fails.
- [X] T050 [P] [US3] Integration tests in `api/tests/integration/wheel-admin.test.js` for the settings lock and approvals:
  - Edits to `Campaign`, `CampaignOutcome` and `CampaignTier` are allowed before `play_starts_at` and refused after.
  - Saving validates that weights sum to 1000 and that the dates are in order.
  - Approving a Steam change updates the participant and non-final claim `steam_url`, and is refused when the new `steam_key` is taken.
  - Rejecting leaves the snapshot unchanged.
  - Creating or editing an event, outcome or tier writes a `campaign_audit_log` entry with before/after values (FR-036).
- [X] T051 [P] [US3] Unit test in `api/tests/unit/steam-price.test.js`: `fetchEurPrice(appId)` builds `appdetails?appids=<id>&cc=de&filters=price_overview` from a numeric id only, parses `final` / `currency`, and returns null on network or format errors. Mock `fetch`.

### Implementation for User Story 3

- [X] T052 [P] [US3] Create `api/src/helpers/steam-price.js` with `fetchEurPrice(appId)` (R12): a numeric id only, a 5 s timeout, and `{ cents, currency }` or null
- [X] T053 [US3] Create `api/src/admin-campaign-actions.js` with handlers `checkPrice`, `markProfileChecked(note)`, `deliver`, `sendBack(reason)`, `approveSteamChange`, `rejectSteamChange` and `resolveFlag`. Each one:
  - wraps its body in try/catch and returns an AdminJS notice;
  - runs its transitions through `wheel-claims.js`;
  - writes `audit()` with `currentAdmin.email`;
  - for deliver and send-back, creates the notification (null actor) and pushes it with `broadcastToUser`.
- [X] T054 [US3] Register the wheel resources in `api/src/admin.js` per contracts/admin-and-jobs.md:
  - `Campaign`, `CampaignOutcome` and `CampaignTier` with `edit`/`new` `isAccessible` only before `play_starts_at`, save-time validation (weights sum to 1000, ordered dates), and `after` hooks on new/edit that call `audit()` with before/after values (FR-036), with no delete.
  - `CampaignClaim` with a default filter of `locked`/`sent_back`, sorted by tier desc with the grand prize first, and the record actions from T053, using Russian labels.
  - `SteamLinkChangeRequest`, and `CampaignFlag` with resolve.
  - `CampaignPlay`, `CampaignParticipant`, `CampaignAuditLog` and `CampaignMailLog` as list/show only.
  - All `bulkDelete`/`delete` disabled.
- [X] T055 [US3] Create the AdminJS page «Колесо» in `api/src/admin-wheel.jsx` (register via `componentLoader` and `pages` in `api/src/admin.js`). Its handler returns players, spins today, users per tier, the current leader, expected cost so far (tier caps, with the leader at the grand-prize cap), jackpots hit, and counts of pending approvals and open flags, with links to the filtered lists. The handler is wrapped in try/catch.
- [X] T056 [US3] Show the queue columns in the `CampaignClaim` list in `api/src/admin.js`: user, tier cap or «Главный приз до 100 €», game link, last price with an over-cap marker, price checked at, Steam target, a «Заблокирован» marker when the owner is banned, profile check note, status and reason

**Checkpoint**: The admin can run the whole 3–4 Jan delivery from the panel.

---

## Phase 7: User Story 5 — Leaderboard, jackpots and grand prize (Priority: P2)

**Goal**: A top-10 leaderboard, a site-wide jackpot toast, and the 100 € grand prize with an earliest-reached tie-break.

**Independent Test**: Seeded totals produce a top 10 with no banned users and no Steam links. A forced jackpot spin broadcasts `campaign_jackpot`. The lock marks the top scorer, breaking ties by the earliest latest spin, and the hand-over moves the prize to the next-ranked eligible user.

### Tests for User Story 5

- [X] T057 [P] [US5] Integration tests in `api/tests/integration/wheel.test.js`:
  - `leaderboard` has ≤10 entries ordered by points with tie order by earliest latest spin, excludes banned users, and has only `rank`, `username` and `points`.
  - A jackpot spin (fixture event with only the jackpot outcome) calls `broadcast('campaign_jackpot', {username, points, label})` and sends an admin alert.
- [X] T058 [P] [US5] Worker tests in `workers/tests/campaign-tick.test.ts` for the grand prize: the lock marks exactly one `is_grand_prize` claim on the top eligible user; a tie goes to the earlier latest spin; a banned top user is skipped. Add an API test in `api/tests/integration/wheel-admin.test.js` that the hand-over moves `is_grand_prize` to the next-ranked eligible claim and writes the audit log.

### Implementation for User Story 5

- [X] T059 [US5] Add the leaderboard to `GET /wheel` in `api/src/routes/campaigns.js`, using `rankParticipants` with a 30 s in-process cache keyed by event id (FR-029). Add `me.rank`.
- [X] T060 [US5] Add jackpot side effects to `POST /wheel/spin` in `api/src/routes/campaigns.js`: after commit, when the outcome `is_jackpot`, call `broadcast('campaign_jackpot', …)` from `api/src/sse.js` and `sendCampaignAdminAlert('jackpot', …)`
- [X] T061 [US5] Add the grand-prize marking to the lock step in `workers/src/jobs/campaign-tick.ts`, ranked by points desc then latest-spin asc over eligible claims
- [X] T062 [US5] Add the «Передать главный приз следующему» handler to `api/src/admin-campaign-actions.js` and register it on `CampaignClaim` in `api/src/admin.js`, with try/catch and audit
- [X] T063 [P] [US5] Create `web/components/WheelLeaderboard.tsx` (top 10, highlighting the current user, «Главный приз — игра до 100 € за 1-е место») and integrate it in `web/components/WheelPage.tsx`
- [X] T064 [P] [US5] Add `'campaign_jackpot'` to `ALL_EVENTS` in `web/context/SSEContext.tsx`. The site has no global toast (the only one is local to `ProfileSocials.tsx`), so create `web/components/JackpotToast.tsx`: it subscribes through the SSE context's `subscribe('campaign_jackpot', …)` and renders its own auto-hiding toast «Игрок {username} сорвал джекпот!». Mount it inside `SSEProvider` in `web/App.tsx` without changing the provider order.

**Checkpoint**: The competitive and excitement layer works on top of US1 and US2.

---

## Phase 8: User Story 6 — Admin email alerts (Priority: P2)

**Goal**: The admin is told when to act: immediate alerts plus the scheduled digest and deadline emails, each sent once.

**Independent Test**: Advance the fixture clock across 10:00 MSK, the lock, the choice deadline and sale end minus 3 h, then run the tick twice. Each scheduled email is sent exactly once (`campaign_mail_log`). With Resend throwing, nothing else fails.

### Tests for User Story 6

- [X] T065 [P] [US6] Worker tests in `workers/tests/campaign-tick.test.ts`:
  - The digest is sent once per Moscow date after 10:00 during spinning; «Уровни зафиксированы» once after the lock; «Дедлайн выбора» once after the choice deadline, with the gift count and € total; «Осталось 3 часа» once, with the unsent count.
  - A send failure records `ok=false` and does not throw.
  - A forced lock-step failure triggers the «[Колесо] Сбой шага блокировки» alert once after the final attempt, and repeated failures on later ticks send no further alert (`campaign_mail_log` `fail_lock:once`).

### Implementation for User Story 6

- [X] T066 [US6] Add scheduled admin emails to `workers/src/jobs/campaign-tick.ts`: insert into `campaign_mail_log` (unique `event, kind, key`) **before** sending, so concurrent ticks cannot double-send, then send via `wheel-mail.ts`. Kinds are `digest:<moscow-date>`, `locked:once`, `deadline:once` and `three_hours:once`, with the Russian subjects from contracts/admin-and-jobs.md.
- [X] T067 [US6] Add the lock/close failure alert to `workers/src/index.ts` (or to the `campaign-tick` worker's `failed` handler): on the final failed attempt, insert `campaign_mail_log` (`fail_lock:once` or `fail_close:once`) and, only if the insert succeeded, send «[Колесо] Сбой шага блокировки» or «[Колесо] Сбой шага закрытия»
- [X] T068 [US6] Verify the API-side immediate alerts are wired with the subjects from contracts/admin-and-jobs.md and links to the AdminJS record: Steam change (T033), IP flag (T034), jackpot (T060) and re-pick on 3–4 Jan (T042). Fix any missing ones in `api/src/routes/campaigns.js` and `api/src/routes/socials.js`.

**Checkpoint**: All stories are complete.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T069 Run the rate-limit checks for both auth states on `/api/v1/wheel/spin` and `/api/v1/wheel/claim` (authenticated per-user key; unauthenticated gets 401 before any state change). Add to `api/tests/integration/wheel.test.js` if not covered.
- [X] T070 [P] Review all new user-visible strings (web components, notification copy, emails, AdminJS labels) for Russian and correct declensions (§II), and scan for leftover English UI copy
- [X] T071 [P] Remove narrating comments from the new files and keep only invariant/why comments (§VII): Moscow day, integer weights, derived ban, lock/close `IS NULL` guards, and the mail-log insert-before-send
- [X] T072 Update the documentation **via the `/docs` skill only**: `docs/api.md` (wheel routes, notification types, `CAMPAIGN_ALERT_EMAIL`), `docs/web.md` (`/wheel`, components, the `campaign_jackpot` SSE event), `docs/infra.md` (`campaign-tick` job, worker `resend`/env), and the `CLAUDE.md` SPECKIT plan pointer to `specs/013-winter-sale-wheel/plan.md`
- [X] T073 Run `make test-all` and the manual scenarios 1–10 in `specs/013-winter-sale-wheel/quickstart.md` against a dev database with shifted event dates
- [ ] T074 Pre-launch operational checks from quickstart.md, done by the owner and not by code: a real EUR→RU and EUR→KZ test gift; set `gifting_steam_url` on the event; set `CAMPAIGN_ALERT_EMAIL=admin@vopley.net` in production and receive one test alert

---

---

## Phase 10: Review amendments (2026-12-02)

- [X] T075 Drop IP storage: remove the `ip` column, IP flags and alerts; add a test proving no IP is stored, in `api/tests/integration/campaigns.test.js`
- [X] T076 Split the API into shared (`/campaigns/current`, `/campaigns/:slug`, `/campaigns/:slug/leaderboard`) and personal (`/campaigns/:slug/me`) endpoints, remove per-play history, and update `web/components/WheelPage.tsx`
- [X] T077 Generalise to campaigns: rename models, tables and modules, add `mechanic` and `kind`, and rewrite the unreleased migration as `api/prisma/migrations/20261202141141_add_campaigns`
- [X] T078 Add the console-player rules line to `web/components/WheelPage.tsx`
- [X] T079 Update the docs via `/docs` and the design doc

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)** has no dependencies.
- **Foundational (Phase 2)** depends on Setup and blocks every story. T004 → T005 → T006 run in order. T007–T016 are parallel after T006. T017 needs T007 and T010. T018 needs T006.
- **US1 (Phase 3)** depends on Foundational. It is the MVP.
- **US4 (Phase 4)** depends on US1's spin route (T022). The tasks are kept separate so the protections are reviewable on their own.
- **US2 (Phase 5)** depends on Foundational. Its PUT claim is independent of US1's UI, but realistic flows need points from US1.
- **US3 (Phase 6)** depends on Foundational and the claim states from US2 (lock creates locked claims; tests can seed them directly).
- **US5 (Phase 7)** depends on US1 (spin, GET) and US2 (lock step in `campaign-tick.ts`).
- **US6 (Phase 8)** depends on the `campaign-tick` wiring from US2 (T047, T048) and the immediate-alert call sites from US4, US2 and US5.
- **Polish (Phase 9)** comes after the desired stories.

### Within Each Story

Write the tests first and confirm they fail. Then build helpers → routes/jobs → admin → web, and integrate last.

### Same-file Sequencing (not parallel)

- `api/src/routes/campaigns.js`: T021 → T022 → T032 → T034 → T042 → T043 → T059 → T060
- `workers/src/jobs/campaign-tick.ts`: T035/T047 (whichever comes first creates the file) → T061 → T066
- `api/src/admin.js`: T054 → T055 → T056 → T062
- `web/components/WheelPage.tsx`: T027 → T036 → T045 → T063

### Parallel Opportunities

- Setup: T002 and T003.
- Foundational: T007–T013, T015 and T016, all after T006.
- US1: tests T019 and T020; web components T024, T025 and T026.
- US4: tests T029, T030 and T031.
- US2: tests T038, T039 and T040; T044 alongside the API tasks.
- US3: tests T049, T050 and T051; T052.
- US5: T063 and T064 alongside the API and worker tasks.
- Two developers can split after Phase 2. Developer A takes the API and workers (US1 API → US4 → US2 → US5 API/worker → US6). Developer B takes the web and admin (US1 web → US2 web → US3 → US5 web).

---

## Parallel Example: User Story 1

```bash
# Tests first (same file, but independent describe blocks written together):
Task: "T019 Integration tests for POST /api/v1/wheel/spin in api/tests/integration/wheel.test.js"
Task: "T020 Integration tests for GET /api/v1/wheel in api/tests/integration/wheel.test.js"

# Web components in parallel while the API is built:
Task: "T024 WheelSpinner in web/components/WheelSpinner.tsx"
Task: "T025 WheelProgress in web/components/WheelProgress.tsx"
Task: "T026 WheelHistory in web/components/WheelHistory.tsx"
```

---

## Implementation Strategy

### MVP First (User Story 1, then 4)

1. Phase 1 Setup, then Phase 2 Foundational: migration, helpers and fixtures.
2. Phase 3 (US1): the daily spin works end to end. **Stop and validate** with quickstart scenarios 1 and 3.
3. Phase 4 (US4): protections in place. Spinning is now launch-safe, and **can ship on 17 Dec on its own**: claims are not needed until the first user reaches 300 points (around day 8).

### Incremental Delivery Against the Calendar

| Must be live by | Stories | Why |
|---|---|---|
| 17 Dec (launch) | US1 + US4 (+ US5 leaderboard/toast if ready) | Spinning starts |
| ~24 Dec | US2 claim form | Users start reaching 300 points around day 8 |
| 2 Jan | US2 lock/close + US3 admin queue + US6 emails | The lock runs 3 Jan 00:00; delivery 3–4 Jan |

### Notes

- [P] tasks touch different files and have no incomplete dependencies.
- Commit after each task or logical group. The branch stays local until you decide to push.
- Every AdminJS handler must catch its own errors, since an uncaught error is fatal in production.
- Never add a delete path to a wheel table (§III).
