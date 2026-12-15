---
description: "Task list for feature 014: events platform with a points system"
---

# Tasks: Events platform («События») with a points system

**Input**: Design documents in `specs/014-events-platform/`:
- [spec.md](./spec.md)
- [technical-constraints.md](./technical-constraints.md) (superseded by [review-changes.md](./review-changes.md) where they differ)
- [plan.md](./plan.md)
- [research.md](./research.md)
- [data-model.md](./data-model.md)
- [contracts/](./contracts/)
- [quickstart.md](./quickstart.md)

**Tests**: These are required. `technical-constraints.md` lists them under "Verification", and the constitution requires a test for every admin action and both auth states for rate limits. Tests run sequentially (never `describe`-level parallel). `[P]` on a test task means it is a different file from the others, not that it runs in parallel.

**Organization**: Phases 1–9 are the original build, grouped by the original user stories US1 to US6; they are historical. Phase 10 applies the 2026-12-15 review: the spec now has US1 to US5, and T096/T097 undo Phase 8 (US6).

## Format: `[ID] [P?] [Story] Description`

- **[P]**: can be done in parallel (a different file, and no dependency on an unfinished task)
- **[Story]**: US1 to US6 from spec.md
- Paths are relative to the repo root: `api/`, `workers/`, `web/`

## Ground rules for every task

- Russian user-visible text, with correct plurals.
- No hard deletes.
- Prisma only. The single raw-SQL exception is `api/src/events/locks.js` and `workers/src/helpers/event-locks.ts` (plan, Complexity Tracking).
- Zod schemas in `api/src/helpers/validation.js`.
- Sparse comments that explain WHY.
- Every write that decides points or prizes goes through the single writer named in plan.md:
  - participation service: participants and actions
  - award service: awards and `remaining`
  - `award-transitions.js`: every status change

---

## Phase 1: Setup (Shared Infrastructure)

**Purpose**: dependencies, env and folders.

- [X] T001 Add the `resend` dependency to `workers/package.json` (same major as `api/package.json`), and run `npm install` in `workers/` to update `workers/package-lock.json`.
- [X] T002 [P] Add `RESEND_API_KEY` and `EMAIL_FROM` to the `workers` service environment in `docker-compose.yml`, `docker-compose.local.yml` and `docker-compose.dev.yml`, mirroring the `api` service entries. Document both in `.env.example` next to the existing API entries.
- [X] T003 [P] Create the empty module folders and registries:
  - `api/src/events/mechanics/index.js`, exporting `const mechanics = {}` and `getMechanic(name, version)`, which throws for an unknown name or version (R16)
  - `api/src/events/prize-kinds/index.js`, exporting `const prizeKinds = {}` and `getPrizeKind(kind)`

  Follow the plain-map pattern of `searchHandlers` in `api/src/routes/search.js`.

---

## Phase 2: Foundational (Blocking Prerequisites)

**Purpose**: schema, migration, gate, locks, eligibility, the points mechanic, the steam_gift kind, the event service, test plumbing and routing. All user stories depend on this phase.

**⚠️ CRITICAL**: No user story work can begin until this phase is complete.

### Schema and migration

- [X] T004 Add the Prisma models to `api/prisma/schema.prisma`, exactly as `data-model.md` defines them:
  - the models: `Event` (`events`), `EventPrize` (`event_prizes`), `EventParticipant` (`event_participants`), `EventAction` (`event_actions`), `EventAward` (`event_awards`), `EventAuditLog` (`event_audit_log`), `EventEmailOutbox` (`event_email_outbox`)
  - all FKs to `users` use `onDelete: Restrict, onUpdate: NoAction`
  - the unique keys and indexes listed in data-model.md, including `(event_id, user_id, idempotency_key)`, `(event_id, user_id, period_key)`, `(event_id, points DESC, reached_points_at)`, `(event_id, social_key)`, `(event_id, status)` on awards, and `(status, next_attempt_at)` on the outbox
  - `starts_at` and `ends_at` nullable (R14)
  - `EventPrize.retired_at` (nullable); `EventParticipant.status` text (`active | withdrew | disqualified`, default `active`) and `in_winner_pool` bool (default false); `EventAward.forfeit_reason` and `manual_check_result` (nullable text)
  - `Notification.event_award_id` (uuid, nullable, relation to `EventAward`, `onDelete: SetNull`)
  - back-relations on `User`
- [X] T005 Create the migration `api/prisma/migrations/<timestamp>_add_events_platform/migration.sql` with `npx prisma migrate dev --name add_events_platform --create-only`. Then append the data inserts to it by hand:
  1. The system account «Администрация». Use a fixed UUID (pick one and put it in T006), username `Администрация`, an unusable `password_hash` (`'!'`), avatar via the same default as `avatarFor`, `is_banned = 0`, and `email` NULL.
  2. The draft winter event (R14, FR-057):
     - slug `winter-sale-2026`, title «Зимняя распродажа», `short_path` `wheel`, `mechanic` `points`, `status` `draft`, timezone `Europe/Moscow`, all dates NULL
     - `config`: allowance `{ per_period: 1, period: "calendar_day" }` and outcomes +10/291, +20/250, +30/180, +50/120, +75/80, +100/50, +200/20, «Джекпот» +500/7 (jackpot), «Суперджекпот» +1000/2 (jackpot)
     - `eligibility`: `{ registered_before: null, min_shouts: 1, shouts_before: null, required_socials: ["steam"] }` (the `null`s block publishing until the admin sets the cutoff, R14)
     - `limits`: `{ participants_per_social: { steam: 1 } }`
     - `settings`: `{ join_mode: "on_first_action", allow_withdraw: false, allow_disqualify: true, top_list_size: 10, gifting_profile_url: null }`
  3. Four `steam_gift` prizes, all with `meta` `{ store_country: "nl" }` and `quantity` NULL:
     - milestone 300 → «Игра из списка желаемого до 5 €», cap 500
     - milestone 500 → «… до 15 €», cap 1500
     - milestone 1100 → «… до 30 €», cap 3000, manual check
     - top rank 1 → «Абсолютный победитель: игра до 100 €», cap 10000, manual check

  Apply it with `npx prisma migrate dev`.
- [X] T006 [P] Create `api/src/helpers/system-user.js`, exporting `SYSTEM_USER_ID` (the UUID from T005), and `workers/src/helpers/system-user.ts` with the same constant.

### Validation and shared helpers

- [X] T007 Add the event Zod schemas to `api/src/helpers/validation.js`:
  - `eventEligibilitySchema` (each key optional and nullable: absent = off, `null` = on but not set), `eventLimitsSchema` (`participants_per_social` only), `eventSettingsSchema` (`join_mode` enum, booleans, `top_list_size` 1–50, nullable `gifting_profile_url` validated as a Steam community URL)
  - `prizeAwardRuleSchema` (a discriminated union, milestone or top)
  - `eventSlugSchema` and `shortPathSchema`, with the reserved lists from R1 and R12, including the `admin*` and `workers*` prefix rule
  - `actBodySchema` (`idempotency_key` uuid, `input` object)
  - `steamChoiceBodySchema` (`app_url` string)
  - `adminReasonSchema` and `adminNoteSchema` (3–300 characters)
  - `manualCheckSchema` (`result`: `passed | failed`, plus a note)

  Russian messages throughout.
- [X] T008 [P] Create `api/src/helpers/steam.js`. Move the `appdetails` fetch out of the proxy route in `api/src/routes/index.js` into `fetchAppDetails(appId, { cc, lang, filters })` (5 s timeout). Keep the proxy route's behaviour and its 1-hour cache unchanged, but route it through the helper. Add `lookupPrice(appId, { storeCountry, currency })`, which returns `{ ok: true, priceMinor, currency, name }` or `{ ok: false, reason }`, as described in R5. A missing `price_overview`, `success:false`, a timeout or a currency mismatch all give `ok:false`.
- [X] T009 [P] Create `api/src/helpers/steam-store-url.js`, exporting `parseSteamStoreUrl(input)` → `{ appId, canonicalUrl }` or `null` (R6). The host must be exactly `store.steampowered.com`, the path `/app/<digits>` with optional suffix. It never fetches anything.
- [X] T010 [P] Extend the existing `web/utils/plural.ts` (it already exports `PluralForms`, `plural(count, forms)`, `pluralize`, `FILE_FORMS` and `IMAGE_FORMS`, used elsewhere): add `POINT_FORMS` (очко/очка/очков) and `ATTEMPT_FORMS` (попытка/попытки/попыток) next to the existing form constants. Don't change the existing signatures.

### Gate, locks, eligibility, transitions, audit

- [X] T011 Create `api/src/events/gate.js`:
  - `getPhase(event, now)`: the half-open ranges in the data model's phase table, empty dates skip their phase, "not visible yet" before the first present date, and `cancelled` and `draft` short-circuit
  - `validateEventDates(event)`: Russian errors for the date order, run on every save
  - `validatePublish(event, prizes)`: `validateEventDates` plus missing `starts_at`/`ends_at`, missing `fulfil_ends_at` with prizes, missing `gifting_profile_url` with a `steam_gift` prize, any eligibility key left `null`, and no outcomes
  - `requireEventPhase(...phases)`: middleware that loads the event through the event service (T018), answers `404` for draft, not-visible-yet, hidden and cancelled events, `410 { error, phase }` for a wrong phase, and sets `req.event`
- [X] T012 Create `api/src/events/locks.js`, the only raw SQL in the API:
  - `lockParticipant(tx, eventId, userId)` and `lockSocial(tx, eventId, socialKey)` with `pg_advisory_xact_lock(hashtextextended(...))` (R2)
  - `lockEventFix(tx, eventId)` (exclusive) and `lockEventFixShared(tx, eventId)` (shared, taken by every `act`), on the same key (R2)
  - `dbClock(tx, timezone)` → `{ dbNow, periodKey, nextPeriodStart }` from one `SELECT clock_timestamp(), (clock_timestamp() AT TIME ZONE $1)::date::text, (((clock_timestamp() AT TIME ZONE $1)::date + 1)::timestamp AT TIME ZONE $1)` (R3). Callers run it only after their locks are taken
- [X] T013 [P] Create `api/src/events/eligibility.js`, exporting `evaluateEligibility(eligibility, { user, participantStatus, shoutCount, socials, isJoining }, now)` → `{ eligible, reasons: [code] }`, plus `REASON_TEXT`, which maps each code to Russian text. Use exactly the codes in `contracts/eligibility-cases.json`. `required_socials` is checked only when `isJoining`. Also export `countQualifyingShouts(prisma, userId, eligibility)`, which counts non-deleted shouts, before `shouts_before` if set.
- [X] T014 [P] Create `api/src/events/award-transitions.js`, exporting `assertTransition(from, to, ctx)` and the allowed map from the data model's transitions, including the four `forfeit_reason` values and which actor may use each. A rejection is never a forfeit. It is the only place transitions are listed. Also export `isVoid({ user, participant })` (banned, or `status = disqualified`).
- [X] T015 [P] Create `api/src/events/audit.js`, exporting `writeAudit(tx, { eventId, actor, action, targetType, targetId, details })`.

### Mechanic and prize kind

- [X] T016 Create `api/src/events/mechanics/points.js` and register it as `points`, version 1, in `api/src/events/mechanics/index.js` (R16). The version-1 module exports:
  - `configSchema`: allowance plus `weighted_draw` outcomes. Points are integers ≥ 0, weights integers ≥ 1, 2 to 24 outcomes, labels 1 to 32 characters.
  - `adminForm`: the descriptor of sections and fields for R11. `rows` for outcomes, with columns label, points, weight and jackpot.
  - `publicView(event, prizes)`: outcomes with their weights, allowance, milestones and top prizes, per `contracts/events-api.md`.
  - `act(ctx, event, participant, input)`: draws with `crypto.randomInt(0, totalWeight)` and returns `{ pointsDelta, result: { outcome_index, label, points, jackpot } }`. No transactions, SSE or HTTP calls.
  - `milestoneFor(points, prizes)` and `nextMilestone(points, prizes)`.
- [X] T017 Create `api/src/events/prize-kinds/steam-gift.js` and register it as `steam_gift`. Exports:
  - `metaSchema`: `store_country`, a lower-case 2-letter code, default `nl`
  - `joinDataSchema`
  - `buildJoinData(socials)`: reads the user's `steam` social and normalises it with `normalizeSocialUrl` from `api/src/helpers/socials.js` into `{ steam: { url, key } }` (R7); returns `null` when there is none
  - `choiceSchema`
  - `validateChoice({ app_url }, prize)`: uses `parseSteamStoreUrl` and `lookupPrice` with the prize's `store_country` and currency. It returns `{ ok: true, choice }`, saving with `price_unchecked: true` when the lookup fails, or `{ ok: false, status: 400|422, error }` for a bad URL or a price over the cap (FR-036)
- [X] T018 Create `api/src/events/event-service.js` with:
  - `getEventBySlug` and `getEventByShortPath`: in-process `Map` cache with a 30 s TTL (R15), including prizes
  - `clearEventCache(eventId?)`
  - `getTopList(eventId, size)`: 15 s cache; only `status = active` participants whose owner is not banned, never `SYSTEM_USER_ID`; ordered by `points DESC, reached_points_at ASC`
  - retired prizes (`retired_at` set) are left out of every query and of `publicView`
  - `getPlace(eventId, participant)`
  - `buildPageState(event, user, now)`: the full `GET /events/:slug` shape from the contract; `me` is null when the user has not joined

### Test plumbing and routing

- [X] T019 Update `api/tests/helpers.js`:
  - add `eventEmailOutbox`, `eventAuditLog`, `eventAward`, `eventAction`, `eventParticipant`, `eventPrize` and `event` to `TABLES`, before `notification` and `user`, children first
  - change the `user` cleanup to `deleteMany({ where: { id: { not: SYSTEM_USER_ID } } })`, so the system account survives
  - `notification` must be cleared before `eventAward`
- [X] T020 Add to `api/tests/fixtures/index.js`:
  - `createEvent(overrides)`: published, points, active now by default, two outcomes, prizes optional
  - `createPrize(eventId, overrides)`
  - `createParticipant(eventId, userId, overrides)`
  - `addSteamSocial(userId, url)`
  - `stubSteamPrice({ appId: { priceMinor, currency } | "fail" })`, which mocks `api/src/helpers/steam.js` `lookupPrice` with `vi.spyOn`
- [X] T021 Create `api/src/routes/events.js`, a thin router with no business rules, and mount it in `api/src/routes/index.js` (`app.use("/api/v1", eventsRouter)`) after the existing routers. It registers only paths with a segment after `/events/`, never the bare `/events` (R1). Add `eventLimiter` in `api/src/app.js`: the same options as `postLimiter`, mounted for `POST` and `PUT` on `/api/v1/events/:slug/*` (R13).
- [X] T022 [P] Extend `web/hooks/useRoute.ts` with routes `{ page: "event"; slug }` for `/events/<slug>` and `{ page: "eventPath"; path }` for any single-segment path that matches no existing route (R12). Unknown multi-segment paths still fall back to `feed`. Add cases to `web/hooks/useRoute.test.ts`.
- [X] T023 [P] Add the event DTO types to `web/types.ts`: `EventPageState`, `EventPhase`, `EventMe`, `EventAward`, `EventOutcome`, `EventTopEntry`, and the `event` addition to `Notification` for the three new types. Match `contracts/events-api.md`.

### Foundational tests

- [X] T024 [P] Unit tests for `getPhase`, `validateEventDates` and `validatePublish` in `api/tests/unit/event-gate.test.js`: every row of the data model's phase table at its start and end ±1 ms, each optional phase skipped (no `claim_ends_at`: fulfilment starts at `ends_at`), "not visible yet", `cancelled` and `draft`, date-order errors, and every publish requirement (including a missing gifting link and a `null` eligibility key).
- [X] T025 [P] Unit tests for `evaluateEligibility` in `api/tests/unit/event-eligibility.test.js`, driven by `specs/014-events-platform/contracts/eligibility-cases.json` (load it with `fs` from the repo root).
- [X] T026 [P] Unit tests for the points mechanic in `api/tests/unit/event-points-mechanic.test.js`:
  - `configSchema` refuses negative points and non-positive weights, and accepts a 0-point outcome
  - `act` picks within the outcomes, using a stubbed `randomInt`
  - `milestoneFor` and `nextMilestone`
- [X] T027 [P] Unit tests in `api/tests/unit/steam-store-url.test.js` (valid and invalid URLs, look-alike hosts, a non-numeric ID) and `api/tests/unit/steam-price.test.js` (`lookupPrice` with mocked `fetch`: the price and currency come from `cc`, a currency mismatch, `success:false`, a timeout, and a free game).
- [X] T028 [P] Unit tests for `assertTransition` and `isVoid` in `api/tests/unit/event-award-transitions.test.js`: every allowed transition passes, and every other pair throws.
- [X] T029 Integration test in `api/tests/integration/events-sse-unaffected.test.js`: with the events router mounted, `GET /api/v1/events` still answers `401 { error: "Unauthorized" }` to a guest, and `GET /api/v1/events/by-path/x` answers `401` as well (R1).

**Checkpoint**: migration applied, the seed is present, and the foundational tests are green. User stories can start.

---

## Phase 3: User Story 1 - Take part in a points event and earn points (Priority: P1) 🎯 MVP

**Goal**: an eligible logged-in user joins (explicitly or by acting), takes their daily action, and sees the server's result, points, milestones, their place and the top list. The wheel front end works on `/wheel`.

**Independent Test**: create an event with the fixture (allowance 1 per day), act once as an eligible user, and see the result and points. A second action the same day is refused and shows the next time. A replay with the same key returns the same result (spec US1).

### Tests for User Story 1

- [X] T030 [P] [US1] Integration tests in `api/tests/integration/events-play.test.js`:
  - `on_first_action` creates a participant and records the Steam link
  - `explicit` mode refuses `act` before `join`, then `join` works
  - a second action the same day gets `429` with `next_action_at`
  - the same `idempotency_key` replays with `replayed: true` and adds one row
  - a 0-point outcome uses up the allowance and leaves points unchanged
  - an action after `ends_at` gets `410` with `phase`
  - `GET /events/:slug` shape, `me`, `place` and `top` per the contract
  - a guest gets `401`
  - a draft, hidden, cancelled or not-yet-visible event gets `404`
  - two events active at once keep separate allowance, points and top lists (FR-007)
- [X] T031 [P] [US1] Concurrency tests in `api/tests/integration/events-concurrency.test.js`:
  - 10 parallel `act` calls with different keys give exactly 1 action (allowance 1)
  - 10 parallel first actions under `on_first_action` give 1 participant
  - parallel calls with the same key give 1 row

### Implementation for User Story 1

- [X] T032 [US1] Create `api/src/events/participation-service.js`, the only writer of `event_participants` and `event_actions`:
  - **`join(user, event)`**, in a transaction:
    1. `lockParticipant`
    2. check eligibility with `isJoining`
    3. build the join data through the event's prize kinds (Steam)
    4. `lockSocial` and check `limits.participants_per_social`
    5. insert the participant
  - **`act(user, event, { idempotency_key, input })`**, in one transaction:
    1. `lockEventFixShared`, then `lockParticipant`
    2. `dbClock`, read after the locks (R3)
    3. on an idempotency hit, return the stored result with `replayed: true`, before any phase check (M2)
    4. check the phase is `active` against `dbNow`; otherwise `410`
    5. load or auto-join (`on_first_action`; auto-join takes `lockSocial` after the participant lock)
    6. refuse `status ≠ active` and ineligible users (without `isJoining`)
    7. count the actions for `periodKey` against `per_period`; refuse with `429` and `next_action_at = nextPeriodStart`
    8. `mechanic.act`
    9. insert the action with `created_at = dbNow`
    10. update `points`, `reached_points_at` (only when `pointsDelta > 0`) and `last_action_at`
    11. clear the top-list cache

  It never writes awards.
- [X] T033 [US1] Implement the US1 routes in `api/src/routes/events.js`, per `contracts/events-api.md`. They parse with Zod and call the services, with no rules in the route:
  - `GET /events/by-path/:path`
  - `GET /events/:slug` (any visible phase)
  - `POST /events/:slug/join` (`registration | active`)
  - `POST /events/:slug/act` (the middleware requires any visible phase only; the service decides `active` after the idempotency lookup, per the contract)

  Every success response includes `server_now`.
- [X] T034 [P] [US1] Create `web/events/useEvent.ts`:
  - fetches `GET /api/v1/events/:slug`, and computes the clock offset from `server_now`
  - `act()` generates `crypto.randomUUID()` per press and keeps it for retries of the same press
  - `join()`
  - any `410` triggers a refetch
  - not optimistic: state changes only from server responses
- [X] T035 [P] [US1] Create `web/events/frontends.ts`, a map from short path to a `React.lazy` component (`wheel` → `./wheel/WheelFrontend`), and `web/events/EventPage.tsx`, the generic page:
  - title, phase
  - the eligibility reasons (Russian)
  - join button (explicit mode), act button with «Следующая попытка через …» and a countdown to `next_action_at`
  - points, milestone progress, own place, top list
  - plurals via `plural()` with `POINT_FORMS` and `ATTEMPT_FORMS` from `web/utils/plural.ts`
  - the login prompt for guests
  - a «Не найдено» state with a link to the feed (`web/events/EventNotFound.tsx`), used on `404` from either path
- [X] T036 [P] [US1] Create `web/events/wheel/WheelSpinner.tsx` and `web/events/wheel/WheelFrontend.tsx`:
  - slices are drawn in proportion to the outcome weights, so jackpots are thin (FR-058)
  - the spin starts on press, rotates until the response arrives, then eases to `result.outcome_index`
  - on error it stops with a Russian message
  - the progress bar and milestones come from `view`
  - shows `settings.gifting_profile_url` and «мы никогда не просим пароль или оплату»
  - reuses `EventPage` sections for eligibility, top list and awards
- [X] T037 [US1] Wire the routes in `web/App.tsx`:
  - `route.page === "event"` renders `EventPage` by slug
  - `route.page === "eventPath"` resolves through `GET /api/v1/events/by-path/:path`; when found, it renders the registered front end for that path, or `EventPage`; on `404` it renders `EventNotFound` (R12: an unknown single-segment path no longer falls back to the feed)
  - no header entry (FR-009)
- [X] T038 [P] [US1] Web unit tests:
  - extend the existing `web/tests/unit/plural.test.ts` with `POINT_FORMS` and `ATTEMPT_FORMS` at 0, 1, 2, 5, 11, 21, 22 and 25
  - `web/tests/unit/wheelSlices.test.ts`: slice angles proportional to the weights, and the angle that lands on a given index

**Checkpoint**: US1 works end to end on a fixture event and on the seeded event once it has dates.

---

## Phase 4: User Story 2 - Win an award, choose a game, receive it (Priority: P1)

**Goal**: wished game during the active phase, awards fixed at `ends_at`, choice and re-pick, notifications and email copies, forfeit at the end of fulfilment.

**Independent Test**: give a participant 500+ points and a saved store link within 15 €. Run the event-phase job after `ends_at`, and see one `chosen` award for the 15 € prize with that game, a notification from «Администрация», and an outbox row. Deliver it through the award service, and see `delivered` plus a notification.

### Tests for User Story 2

- [X] T039 [P] [US2] Integration tests in `api/tests/integration/events-choice.test.js`:
  - the draft choice is refused below the first milestone (`409`)
  - a bad URL gets `400`
  - a price over the cap gets `422`
  - a lookup failure saves the choice with `price_unchecked`
  - reaching a higher milestone allows a pricier game
  - an award choice in claiming works; after claiming ends it gets `410`
  - a rejected award can re-pick in fulfilment
  - someone else's award gets `404`
  - an owner who became ineligible (e.g. banned) gets `403` on an award choice (FR-016)
  - each successful save writes one `choice_saved` outbox row for a user with an email, and none for a user without one
- [X] T040 [P] [US2] Worker tests in `workers/tests/event-phase.test.ts`:
  - fixing picks the highest milestone only
  - the top place replaces the milestone award
  - ties go to the earlier `reached_points_at`
  - ineligible, banned, disqualified and withdrawn participants get nothing
  - a draft choice within the cap gives `chosen`, otherwise `pending_choice`; a draft over the cap of a fallback prize gives `pending_choice`
  - `target` is copied, and `in_winner_pool` is set exactly on the eligible participants
  - notifications are sent by `SYSTEM_USER_ID`, and outbox rows are written; with no claiming phase, a `pending_choice` award uses the "can no longer be claimed" text
  - a limited stock of 1 gives exactly 1 award, and the next participant falls to the lower milestone that has stock (FR-030)
  - two `runEventPhase` calls started in parallel give one set of awards and never exceed stock (M10)
  - an `act` transaction holding the shared lock across `ends_at` is counted: fixing waits for it, and the participant's award reflects that action's points (H2)
  - running it twice changes nothing
  - forfeit at `fulfil_ends_at` changes only non-final awards, sets `forfeit_reason = fulfilment_ended`, sends no notification, and a second run changes nothing
- [X] T041 [P] [US2] Worker eligibility parity test in `workers/tests/event-eligibility.test.ts`, driven by `specs/014-events-platform/contracts/eligibility-cases.json`.
- [X] T042 [P] [US2] Worker tests in `workers/tests/event-email.test.ts` (Resend mocked):
  - pending rows are sent and marked `sent`
  - a failure increments `attempts`, sets `last_error` and backs off
  - after 5 attempts the row is `failed`
  - with no API key, the email is logged and the row marked `sent`
  - the action that produced a row is never affected

### Implementation for User Story 2

- [X] T043 [US2] Add `setDraftChoice(user, event, body)` to `api/src/events/participation-service.js`, in a transaction under `lockParticipant`:
  1. require `status = active`, eligible, phase `active`
  2. require a milestone reached; take the prize from `milestoneFor`
  3. `prizeKind.validateChoice`
  4. store `draft_choice`
  5. enqueue a `choice_saved` email through `notify.js`
- [X] T044 [US2] Create `api/src/events/notify.js`:
  - `notifyAward(tx, award, type)`: inserts a `notifications` row with `actor_id = SYSTEM_USER_ID`, `event_award_id` and the type; after commit it calls `broadcastToUser`
  - `enqueueEmail(tx, { userId, eventId, kind, payload })`: inserts an `event_email_outbox` row only when the user has an email, with `next_attempt_at = now()`
- [X] T045 [US2] Create `api/src/events/award-service.js`, the only writer of `event_awards` and `event_prizes.remaining`. For this story, add `setChoice(user, event, awardId, body)`:
  - phase and status per the contract: `pending_choice | chosen` in claiming, `rejected` in claiming or fulfilment
  - refuse a void or foreign award
  - re-check eligibility as on `act` (FR-016, without the profile-link condition): `403` with reasons
  - `validateChoice` against the award's prize
  - `assertTransition`, then status `chosen`
  - enqueue a `choice_saved` email
- [X] T046 [US2] Add the routes `PUT /events/:slug/draft-choice` (`active`) and `PUT /events/:slug/awards/:id/choice` (`claiming | fulfilment`; the service checks the status-specific rule) to `api/src/routes/events.js`. Add `awards` and `draft_choice` to `buildPageState` in `api/src/events/event-service.js`, with a derived `can_choose`, `void` and `is_top_place`.
- [X] T047 [US2] Extend `api/src/routes/notifications.js`. For the types `event_award_pending | event_award_rejected | event_award_delivered | event_award_forfeited`, include `event: { title, path, prize_title, reason, can_claim }` by joining `event_award → prize → event`. `path` is `"/" + short_path` or `/events/<slug>`.
- [X] T048 [P] [US2] Create `workers/src/helpers/event-eligibility.ts` (the same rules and reason codes as `api/src/events/eligibility.js`, R8) and `workers/src/helpers/event-locks.ts` (`lockEventFix` with the same key format as the API).
- [X] T049 [US2] Create `workers/src/jobs/event-phase.ts`, exporting `createEventPhaseWorker()` and the testable `runEventPhase(prisma, now)`, per `contracts/admin-and-jobs.md`:
  - **fix**: under the exclusive `lockEventFix`, when `awards_fixed_at` is null and `now ≥ ends_at`, assign awards in one transaction:
    1. rank the eligible participants and set `in_winner_pool` on them
    2. assign the top places
    3. give the others their highest milestone, one award each, with atomic stock (`updateMany … remaining > 0`, with fallback to the next lower milestone that has stock)
    4. create the awards from `draft_choice`, as `chosen` only when within the prize's cap
    5. send the notifications (`SYSTEM_USER_ID`) and write the outbox rows
    6. audit `awards.fix` with actor `system:event-phase`
    7. set the marker
  - **forfeit**: when `forfeited_at` is null and `now ≥ fulfil_ends_at`, forfeit the non-final awards with `forfeit_reason = fulfilment_ended`, audit, and set the marker
- [X] T050 [US2] Create `workers/src/jobs/event-email.ts`, exporting `createEventEmailWorker()` and `runEventEmail(prisma, now, sender)`. Batch of 50, send through Resend with a Russian subject and body per `kind`, including `award_forfeited` (link to the event path), backoff `2^attempts` minutes, failed after 5 attempts. Without `RESEND_API_KEY`, log the email and mark the row sent.
- [X] T051 [US2] Register both jobs:
  - queues `eventPhaseQueue` and `eventEmailQueue` in `workers/src/queues.ts`
  - every-minute schedulers (`* * * * *`) in `workers/src/scheduler.ts`
  - workers and Bull Board adapters in `workers/src/index.ts`
- [X] T052 [P] [US2] Frontend for awards:
  - an awards section in `web/events/EventPage.tsx`, also used by the wheel: the prize title and cap, the status in Russian, the choice with its price or «Цена не проверена», the rejection reason, and a store-link form shown when `can_choose`
  - the wished-game form during the active phase once a milestone is reached
  - API calls in `web/events/useEvent.ts`
- [X] T053 [P] [US2] Render the four new notification types in `web/components/NotificationDropdown.tsx`, with Russian texts naming `event.prize_title` and, for a rejection or forfeit, `event.reason`. An `event_award_pending` with `can_claim = false` uses the "can no longer be claimed" text. A click navigates to `event.path`.

**Checkpoint**: the full award loop works with the job run by hand; awards are delivered through the US4 actions.

---

## Phase 5: User Story 3 - Admin creates and configures an event (Priority: P1)

**Goal**: create, configure (through the descriptor form), publish and cancel events in AdminJS, with the freeze at the start.

**Independent Test**: create a points event in `/admin` with three outcomes (one at 0 points), two milestones and a top prize, then publish it. It is reachable at its short path and at `/events/:slug`. Editing the rules after the start is refused.

### Tests for User Story 3

- [X] T054 [P] [US3] Unit tests in `api/tests/unit/admin-events.test.js`, section "configure / publish / cancel". `configure`:
  - saves valid sections
  - returns Russian field errors for bad outcomes, eligibility and prizes
  - refuses after `starts_at`
  - writes an audit row

  `publish`:
  - refuses bad dates or missing ones
  - succeeds and clears the cache

  `cancel` is final. Before fixing it creates no awards (the job skips the event); after fixing it forfeits only undelivered awards with `cancelled`, notifies their owners, leaves delivered ones alone, and afterwards `deliver`, `override` and `recalculateWinners` are refused. A reserved, `admin*`/`workers*`-prefixed or duplicate short path is refused. No action throws past its handler.

  `configure` upserts: an edited prize keeps its `id`, a removed prize gets `retired_at` and its row still exists (no delete), and a new prize starts with `remaining = quantity`.

  `publish` also refuses a missing gifting profile link with a `steam_gift` prize, and a `null` eligibility key (the seed as-is).

  The Event `before` hook: `status` in the payload is ignored, out-of-order dates are refused, a change to `timezone` or `starts_at` after the start is refused, and each save writes an `event.edit` audit row.

  `override`: refused without a reason; refused for the mechanic, the timezone, a past date or a new past value; after fixing, refuses a lower cap or quantity and retiring an awarded prize but accepts a higher cap, more stock and a new title; writes `event.override` with before, after and the reason.

### Implementation for User Story 3

- [X] T055 [US3] Create `api/src/admin-event-actions.js` with these handlers, each wrapped in try/catch returning an AdminJS notice and auditing with the admin's email:
  - **`configure`**:
    1. validate the rules with `mechanic.configSchema`, plus the eligibility, limits and settings schemas
    2. validate each prize with `prizeAwardRuleSchema` and `prizeKind.metaSchema`, and check that thresholds and ranks are unique
    3. refuse if `now ≥ starts_at`
    4. in one transaction, write the event's `jsonb` fields and upsert the prizes by `id`: update existing ones, create new ones with `remaining = quantity`, and set `retired_at` on prizes missing from the form. Never delete a prize row (§III, analyze C1)
    5. clear the cache
  - **`override`**: the same validation as `configure` plus a required reason and the limits in the data model's "Override" section; one transaction; audit `event.override` with before, after and the reason; clear the cache
  - **`publish`**: `validatePublish(event, prizes)`, then set the status and clear the cache
  - **`cancel`**: any phase, final, with confirmation. Under the exclusive `lockEventFix`, sets the status and, when awards are fixed, forfeits every undelivered award through the award service (`forfeit_reason = cancelled`, «Событие отменено», `event_award_forfeited` + `award_forfeited`); audit `event.cancel`; clear the cache
- [X] T056 [US3] Create `api/src/admin-event-editor.jsx`, an AdminJS custom component rendered by the `configure` action (R11):
  - it renders the sections «Правила», «Участие», «Условия участия», «Лимиты» and «Призы» from the descriptor the action returns (`mechanic.adminForm` plus the platform descriptors)
  - outcome rows show their chance as weight ÷ sum, in %
  - prize rows include the store country (default `nl`)
  - it posts the values back and shows field errors
  - read-only in `configure` once the event has started; editable in `override`, with the reason field and a before/after confirmation list

  Register it in the `componentLoader` in `api/src/admin.js`.
- [X] T057 [US3] Register the AdminJS resources in `api/src/admin.js`:
  - **`Event`**:
    - list: title, slug, short_path, status, a computed phase, dates
    - edit: title, description, short_path, dates, timezone. `status` and the `jsonb` fields are not shown
    - a `before` hook on `new` and `edit`, per the contract: drops `status`, validates `short_path` and timezone, runs `validateEventDates`, applies the freeze, writes the `event.edit` audit row
    - actions: `configure` (component), `override` (component, shown only after the start), `publish`, `cancel`
    - `delete` and `bulkDelete` disabled
  - **`EventPrize`**: list and show only, with `retired_at`
  - **`EventAuditLog`** and **`EventEmailOutbox`**: read-only, with `new`, `edit` and `delete` disabled

  Every date, status or short-path save clears the event cache.
- [X] T058 [US3] Seed check in `api/tests/integration/events-seed.test.js`. Run the seed from the migration: since tests run `cleanDb`, re-insert by executing the migration's data SQL, or assert on a fresh test database before `cleanDb`, whichever the existing harness supports. Assert that the draft `winter-sale-2026` exists with `short_path` `wheel`, nine outcomes, the four prizes with `store_country` `nl`, no dates, `registered_before` and `shouts_before` present as `null`, `gifting_profile_url` `null`, and that `validatePublish` refuses it as seeded.

**Checkpoint**: an admin can build and publish any points event without code.

---

## Phase 6: User Story 4 - Admin works the award queue (Priority: P1)

**Goal**: the queue, deliver, reject, manual check, price refresh, target change and winners recalculation.

**Independent Test**: with fixed awards at different caps, open the queue. It is ordered by cap, with the markers shown. Deliver, reject and manual check work, a disallowed transition is refused, and every action is audited.

### Tests for User Story 4

- [X] T059 [P] [US4] Unit and integration tests in `api/tests/unit/admin-events.test.js`, section "queue":
  - `deliver` is refused without a manual check where one is required, and for a banned or disqualified owner; it succeeds otherwise, with a notification and an outbox row
  - `reject` requires a reason, then notifies
  - `manualCheck` requires a result and a note; `passed` unlocks `deliver`; `failed` forfeits the award with `check_failed`, notifies (`event_award_forfeited`) and queues `award_forfeited`
  - `reject` leaves the award `rejected`, never forfeited, and the owner can re-pick
  - `checkPrices` updates the price fields and changes no status
  - `changeTarget` is refused when that Steam key is already used; it updates the non-final awards' `target`
  - delivered and forfeited awards cannot change
  - each action writes an audit row

  Also `api/tests/integration/events-admin.test.js`, for `recalculateWinners`:
  - a top winner who is banned after fixing: the prize moves to the next pool member; the old award is forfeited `moved`, the new holder's undelivered milestone award is forfeited `moved`, and the new holder gets a top award (notification + outbox)
  - a top winner whose choice was **rejected**: nothing moves (H4)
  - a top winner whose check **failed**: the prize moves, and the former winner, still eligible, gets a new milestone award
  - the next participant's milestone award is already **delivered**: it stays delivered, and they get the top award as well
  - a top award already delivered never moves; a reinstated former winner then gets their milestone award
  - disqualify the top winner, recalculate, reinstate, recalculate: the prize comes back when the interim holder's award is undelivered, and the interim holder gets their milestone back
  - a participant outside `in_winner_pool` (ineligible at fixing) never gets an award
  - a choice carries over only within the new cap
  - with a limited stock, a recalculation running in parallel with another never exceeds stock (M10)
  - a second run changes nothing
  - refused outside `claiming | fulfilment`

### Implementation for User Story 4

- [X] T060 [US4] Add to `api/src/events/award-service.js`:
  - `deliver(admin, awardId)`
  - `reject(admin, awardId, reason)`
  - `recordManualCheck(admin, awardId, { result, note })`: `failed` forfeits with `check_failed` and notifies
  - `refreshPrices(admin, awardIds)`: `lookupPrice` by `choice.app_id` with the prize's store country
  - `changeTarget(admin, participantId, steamUrl)`: under `lockSocial`, with the limit check, updating `kind_data`, `social_key` and the non-final awards' `target`
  - `recalculateWinners(admin, eventId)`: under `lockEventFix`, the reconcile algorithm in the data model ("Recalculating winners"); new rows only, never rewrites; notifies every new holder (`event_award_pending` + `award_won`) and every `moved` owner (`event_award_forfeited` + `award_forfeited`)

  Each one uses `assertTransition` and `isVoid`, notifies and enqueues where the contract says, and writes an audit row.
- [X] T061 [US4] Add the queue actions to `api/src/admin-event-actions.js`:
  - `deliver`, `reject` (with a reason form), `manualCheck` (with a note form) and `checkPrices` (record and bulk) on the Award resource
  - `queue` and `recalculateWinners` on Event
  - `changeTarget` on Participant

  Each is wrapped and audited.
- [X] T062 [US4] Register the `EventAward`, `EventParticipant` and `EventAction` resources in `api/src/admin.js`:
  - **Award**:
    - list columns: user, prize title and cap, game link, last price, an over-cap or «Цена не проверена» marker, target Steam URL, «Заблокирован» when void, «Нужна проверка профиля» (or the check result), status, reason, forfeit reason
    - sorted by cap descending
    - the actions from T061
  - **Participant**: list and show with status, points, computed place, social_key and joined; an `actions` redirect to the filtered Action list; `changeTarget`
  - **Action**: read-only

  No `new`, `edit` or `delete` on any of the three.

**Checkpoint**: the admin can run a full gifting window from the panel.

---

## Phase 7: User Story 5 - Eligibility and abuse protection (Priority: P1)

**Goal**: guests refused, Russian reasons shown, the Steam link recorded at joining and protected, one participant per Steam profile, the hard stop, rate limits.

**Independent Test**: try to act as a guest, a banned user, a late-registered account, an account with too few shouts, and an account with no Steam link. Each is refused with a reason. Change the profile's Steam link after joining, and the gift target is unchanged.

### Tests for User Story 5

- [X] T063 [P] [US5] Integration tests in `api/tests/integration/events-eligibility.test.js`:
  - each ineligible case gets `403` with Russian `reasons` on `join` and `act`, and `GET /events/:slug` shows `eligibility.reasons`
  - removing the Steam social after joining still allows `act`
  - changing the profile Steam URL does not change `kind_data` or award `target`
  - a second account with the same normalised Steam URL is refused (`409`), also when the first participant has withdrawn or is disqualified (FR-042)
  - a banned participant is refused on `act`
- [X] T064 [P] [US5] Rate-limit tests in `api/tests/integration/events-rate-limit.test.js`, both auth states:
  - a guest `POST /events/:slug/act` gets `401`, never `429` first
  - a logged-in user gets `429` after the `eventLimiter` limit (use a test override of `max`, if the existing `postLimiter` tests do so; otherwise mirror them)

### Implementation for User Story 5

- [X] T065 [US5] Make sure `participation-service.join` and `act` map every eligibility reason code to `REASON_TEXT` in the `403` body, and that `buildPageState` returns `eligibility.reasons` for logged-in non-participants and for participants. Fix any gap found by T063 in `api/src/events/participation-service.js` and `api/src/events/event-service.js`.
- [X] T066 [P] [US5] Exclude `SYSTEM_USER_ID` from user search in `api/src/routes/search.js` and from user listings and mention autocomplete in `api/src/routes/users.js`. Add regression cases to `api/tests/integration/users.test.js`.
- [X] T067 [US5] Hard-stop tests in `api/tests/integration/events-concurrency.test.js`:
  - With `ends_at` 300 ms ahead, fire actions in a loop across the boundary. No action row has `created_at ≥ ends_at`, and every refused one has `410`.
  - **Lock wait across the boundary**: hold the participant lock in a test transaction, start an `act` just before `ends_at`, release the lock after `ends_at`. The `act` must get `410` and write nothing; this fails if the clock is read with `now()` or before the lock (H2).
  - `created_at` of a recorded action equals the `clock_timestamp()` read after the lock, not the transaction start (compare with a timestamp taken by the test before releasing the lock).
  - A retry with an already-used `idempotency_key` after `ends_at` returns the stored result with `replayed: true`, not `410` (M2).

**Checkpoint**: the protections pass under tests.

---

## Phase 8: User Story 6 - Leave an event or be disqualified (Priority: P2)

**Goal**: self-withdraw and admin disqualification, each behind its own event setting.

**Independent Test**: in an event that allows withdrawing, leave as a participant. Actions are refused and no award is created at fixing. Disqualify another participant: their award is void and delivery refused. Reinstate them: it is restored.

### Tests for User Story 6

- [X] T068 [P] [US6] Integration tests in `api/tests/integration/events-withdraw.test.js`:
  - `withdraw` is refused when `allow_withdraw` is false
  - otherwise the status becomes `withdrew`, non-final awards are forfeited with `forfeit_reason = withdrew`, and `act`, `join` and choices are refused afterwards
  - points are kept
- [X] T069 [P] [US6] Admin tests in `api/tests/unit/admin-events.test.js`, section "participants":
  - `disqualify` and `reinstate` are offered only when `allow_disqualify` is on
  - they toggle `status` between `active` and `disqualified`, make awards void and valid again, and never move a prize by themselves
  - each is audited

### Implementation for User Story 6

- [X] T070 [US6] Add `withdraw(user, event)` to `api/src/events/participation-service.js`, under `lockParticipant`. It sets `status = withdrew` and calls the award service to forfeit the non-final awards, as one transaction with `reason` «Участник покинул событие». Add the route `POST /events/:slug/withdraw` in `api/src/routes/events.js`, with phases `registration | active | claiming | fulfilment`.
- [X] T071 [US6] Add `disqualify(admin, participantId)` and `reinstate(admin, participantId)` to `api/src/events/participation-service.js` (audited), plus the matching Participant actions in `api/src/admin-event-actions.js` and `api/src/admin.js`. Each action has `isAccessible`, checking `event.settings.allow_disqualify`. When the participant holds or held a top-place award, the success notice reminds the admin to run «Пересчитать победителей».
- [X] T072 [P] [US6] Add a «Покинуть событие» button with a confirmation dialog to `web/events/EventPage.tsx`, shown only when `settings.allow_withdraw` and the participant is active. Show the withdrawn and disqualified states with Russian text.

**Checkpoint**: all six stories are complete.

---

## Phase 9: Polish & Cross-Cutting Concerns

- [X] T073 [P] Run `npm run lint` in `api/` and the lint/type check in `web/` and `workers/`, and fix any findings in the new files.
- [X] T074 [P] Check every user-visible string added under `api/src/events/`, `api/src/admin-event-*`, `web/events/` and `workers/src/jobs/event-*.ts`. Each must be Russian, with plurals from `plural()` and no English copy (Constitution §II). In the same pass, check by review that nothing added stores a network address (no IP column, no IP in `details` or `payload`; FR-043), and that no route or action cashes out, sells or transfers points (FR-040).
- [X] T075 Run `make test-all` and fix any failures.
- [X] T076 Run the manual scenarios in `specs/014-events-platform/quickstart.md` against `make local`. The Playwright MCP is available on `localhost:3006` for the `/wheel` checks. Record the results in this file under the checkpoint notes.
  - **T076 results (2026-12-13, `make local`, Playwright + admin UI)**:
    - 1.1–1.4 pass: the configure editor shows the 9 outcomes in %; publishing the seed is refused, naming every missing field; out-of-order dates are refused in Russian; the edit form has no status field; publishing writes `event.edit`/`event.configure`/`event.publish` audit rows.
    - 1.5 pass: after the start, configure is read-only and points to «Изменить после старта». 1.6 pass: the override shows a before/after confirmation, needs a reason, saves and writes `event.override`.
    - 1.7 pass: unknown paths and the event before its start show «Не найдено».
    - 2.1–2.2 pass after a fix: the wheel never turned, because `WheelFrontend` did not pass its ref to `WheelSpinner`. With the fix it lands on the slice the server returned (`wheelFrontend.test.tsx` now covers this). The countdown and the hidden button after the attempt are correct.
    - 2.4 pass: a user with no Steam link sees «Добавьте ссылку на Steam в профиль» and no button. 2.5 pass: a guest sees «Войдите, чтобы участвовать»; a guest `GET /api/v1/events` gets 401.
    - 3.1–3.2 pass against the live Steam store: over-limit games are refused with the price («Игра стоит 9,69 €, лимит — 5 €»), non-store links are refused, and an unpriced game is kept as «Цена не проверена».
    - 3.3 pass: at `ends_at` the worker tick fixed the top award, carried the wished game over, and sent `event_award_pending` from «Администрация». Fix: the notification said «Выберите игру» when a game was already carried over, so the DTO now has `game_name`.
    - 3.4–3.6 pass: the queue shows the markers; reject with a reason notifies the winner, who replaces the game; «Подарено» is refused until a passed profile check is recorded, then delivers, notifies and writes the audit row.
    - 3.7: outbox rows are written for every event; sending fails locally (no valid `RESEND_API_KEY`) and retries with backoff, as designed.
    - 3.8 (forfeit at fulfilment end) was not run live, because the only award was delivered. It is covered by `workers/tests/event-phase.test.ts`.
    - Small fix: the page no longer shows «До следующего приза» once the event has ended.
- [X] T077 Update the documentation through the `/docs` skill only, never by hand:
  - **`CLAUDE.md`**: point the SPECKIT plan block at `specs/014-events-platform/plan.md`; add a Key Reference Files row for the events platform; add a Common Mistakes entry each for `/api/v1/events` (the exact path is the SSE stream) and for the system account being excluded from listings. Remove the stale claim that the system account «Администрация» and its search exclusion already exist from `add_campaigns`: that was reverted in #179, and this feature creates them (analyze L7)
  - **`docs/api.md`**: the routes, schema and notification types
  - **`docs/infra.md`**: the `event-phase` and `event-email` jobs, and the workers' Resend env
  - **`docs/web.md`**: event routes, front-end registry
  - **`docs/testing.md`**: the eligibility cases file, and `cleanDb` keeping the system account

---

## Dependencies & Execution Order

### Phase Dependencies

- **Setup (Phase 1)**: no dependencies.
- **Foundational (Phase 2)**: depends on Setup. Blocks every user story.
- **US1 (Phase 3)**: depends on Foundational. This is the MVP.
- **US2 (Phase 4)**: depends on Foundational. It uses US1's participation service (T032) for points, but its tests seed points through fixtures, so it can start in parallel with US1 once T032 exists.
- **US3 (Phase 5)**: depends on Foundational only. It is independent of US1 and US2.
- **US4 (Phase 6)**: depends on US2's award service (T045) and notify (T044).
- **US5 (Phase 7)**: depends on US1 (join and act exist).
- **US6 (Phase 8)**: depends on US1 (participation service) and US2 (award forfeiting).
- **Polish (Phase 9)**: after all the stories.

### Within each story

The tests are written first and must fail, then services, then routes and actions, then UI.

### Parallel opportunities

- Setup: T002 and T003.
- Foundational: T006, T008, T009 and T010 together. After T011 and T012: T013, T014 and T015 together. The tests T024 to T028 together. T022 and T023 together with the API work.
- US1: T030 and T031 (tests); T034, T035 and T036 (web) while T032 and T033 are built.
- US2: T039 to T042 (tests); T048 with T043 to T047; T052 and T053 (web).
- US3 can be done entirely in parallel with US1 and US2 by another developer.
- US5: T063, T064 and T066.

---

## Parallel Example: User Story 1

```text
# Tests first (different files):
T030 api/tests/integration/events-play.test.js
T031 api/tests/integration/events-concurrency.test.js

# Web front end alongside the service work (different files):
T034 web/events/useEvent.ts
T035 web/events/frontends.ts + web/events/EventPage.tsx
T036 web/events/wheel/WheelSpinner.tsx + WheelFrontend.tsx
```

## Parallel Example: User Story 2

```text
T039 api/tests/integration/events-choice.test.js
T040 workers/tests/event-phase.test.ts
T041 workers/tests/event-eligibility.test.ts
T042 workers/tests/event-email.test.ts
T048 workers/src/helpers/event-eligibility.ts + event-locks.ts
```

---

## Implementation Strategy

### MVP first (User Story 1)

1. Phases 1 and 2, the foundation and the seed.
2. Phase 3 (US1). Players can join and spin on `/wheel`, and see points, milestones and the top list.
3. **Stop and validate** with quickstart scenario 2.

### Incremental delivery

1. Add US3, so the admin can configure and publish without SQL.
2. Add US2 and US4, the award loop end to end: fix, choose, deliver, forfeit.
3. Add US5 (protections hardened and tested), then US6 (withdraw and disqualify).
4. Polish, and docs through `/docs`.

The minimum shippable event is US1, US2, US3, US4 and US5. All of those are P1. US6 can follow.

---

## Notes

- **Stock fallback** (plan deviation 6): confirmed by the user; now FR-030.
- **Cancel after fixing** (analyze H6): decided by the user, option B, now FR-006. Cancel forfeits undelivered awards itself, so the forfeit job (T049) still only looks at published events.
- **Seeding**: the seed's `starts_at` and `ends_at` are NULL, so publishing is the only way to make it live. Never set its dates in the migration.
- **Commits**: commit after each task or logical group. Don't commit until the user asks.

---

## Phase 10: Convergence

**Order**: T078 first (everything depends on the schema). Then T079 → T080; T081 before T082, T095 and T103; T093 before T092. The rest in any order, each with its own tests where T104 names them; T104 catches whatever is left, then T105–T108.

- [X] T078 Edit the migration `api/prisma/migrations/20261213163236_add_events_platform/migration.sql` and `api/prisma/schema.prisma` in place (never applied outside local DBs; no second migration) to the shape in `data-model.md`. `events`: drop `short_path`, `mechanic_version`, `status`, `timezone`, `visible_from`, `registration_starts_at`, `fulfil_ends_at`, `hidden_at`, `limits`, `settings` and `events_status_starts_at_idx`; rename `config` → `game_config` and `forfeited_at` → `unclaimed_forfeited_at`; add `frontend TEXT NULL`, `gifting_profile_url TEXT NULL`, `top_list_size INT NOT NULL DEFAULT 10`. `event_prizes`: drop `requires_manual_check`. `event_participants`: drop `status`, `draft_choice`, `social_key`, `in_winner_pool`; add `steam_id TEXT NOT NULL` with `@@unique([event_id, steam_id])`. `event_awards`: drop `manual_check_*`. Drop `event_audit_log` and `event_email_outbox`. `notifications`: drop `event_award_id`, its FK and relation; add `payload JSONB NULL`. Seed `winter-sale-2026` per FR-057 (draft, no dates, `frontend='winter-wheel'`, eligibility `{ registered_before: null, min_shouts: 1 }`). Update the AdminJS property lists of Event, Participant and Award in `api/src/admin-event-resources.js` to `contracts/admin-and-jobs.md`. Then `prisma migrate reset` the local dev and test DBs. Keep CRLF endings on CRLF files. Per FR-001, FR-018, FR-057 (contradicts)
- [X] T079 Rewrite `getPhase` in `api/src/events/gate.js` and its copy in `workers/src/jobs/event-phase.ts`: phases `draft` (`starts_at` null or in the future), `active`, `claiming` (until `claim_ends_at`), `hidden`; remove `status`, `cancelled`, `announced`, `not_visible`, `registration`, `fulfilment` and `results`. Update every `requireEventPhase` call site in `api/src/routes/events.js` and every visibility check (event-service, notifications, admin, workers) to go through `getPhase` per FR-011, FR-013 (contradicts)
- [X] T080 Replace publish with a readiness check on save: in `api/src/events/gate.js`, date order `starts_at < ends_at < claim_ends_at`, and whenever `starts_at` is set require `ends_at`, `claim_ends_at`, valid `game_config` with ≥ 1 outcome, ≥ 1 non-retired prize, `gifting_profile_url` when a `steam_gift` prize exists, and no `null` eligibility key. Run it from the Event `before` hook (`api/src/admin-event-resources.js`) and from `configure` (`api/src/admin-event-actions.js`) on the merged record. Remove the `publish` and `cancel` actions and the `cancelled` forfeit path per FR-012, FR-006, US3/AC2 (contradicts)
- [X] T081 Join by Steam link: `POST /events/:slug/join { steam_url }`, phase `active` only. Add `steamProfileBodySchema` to `api/src/helpers/validation.js` (Constitution §IV), reused by T082 and T095; its refinement reuses `validateSocialUrl("steam", …)` + `normalizeSocialUrl`, then requires `^/profiles/(7656119\d{10})/?$` and refuses `/id/<name>` with the Russian hint from `contracts/events-api.md`; the capture is `steam_id`, the URL goes to `kind_data.steam.url`. Map P2002 on `(event_id, steam_id)` to 409 «Этот профиль Steam уже участвует». `act` refuses a non-participant with 403 «Сначала укажите профиль Steam». Remove the `on_first_action` path, `join_mode` and the social lock from `api/src/events/participation-service.js` and `api/src/events/locks.js` per FR-017, FR-041, FR-042, US1/AC1, US1/AC2, US5/AC4, US5/AC5 (contradicts)
- [X] T082 Add `PUT /events/:slug/steam-profile { steam_url }` in `api/src/routes/events.js` + participation service: phase `active` only, the T081 validator, updates `kind_data` and `steam_id`, 404 when not joined, rate-limited by `eventLimiter` per US1/AC10, FR-041, FR-054 (missing)
- [X] T083 Reduce eligibility to `registered_before` (strict `user.created_at < registered_before`) and `min_shouts` (all non-deleted shouts) in `api/src/events/eligibility.js` and `workers/src/helpers/event-eligibility.ts`. Remove `min_account_age_days`, `shouts_before`, `required_socials`, `buildJoinData(socialRows)`, the socials lookup in `loadEligibilityContext`, and the participant-status reasons. Update the Zod schema in `api/src/helpers/validation.js`, the admin «Условия участия» form (a datetime field «Зарегистрирован до»), the refusal texts, and both tests that load `contracts/eligibility-cases.json` (participant status and `is_joining` are gone from the cases) per FR-015, FR-016 (contradicts)
- [X] T084 Add the `frontend` field: `api/src/events/frontends.js` exports `FRONTENDS = ["winter-wheel"]`; Zod validation and an admin select over it (pattern: `EventMechanicField`); include `frontend` in the event DTO. In `web/events/frontends.ts` key the registry by front-end name, and in `web/events/EventPage.tsx` pick by `event.frontend`: null → generic page, unknown name → «Оформление события не найдено» plus `console.error(name)`, never the generic page. Add a web unit test that reads `api/src/events/frontends.js` as text and asserts every name has a registry entry per FR-009, US3/AC7, SC-002 (contradicts)
- [X] T085 Make the slug the only address: remove `short_path` from `event-service.js`, `notify.js`, `api/src/routes/notifications.js`, `admin-event-resources.js`, `admin-event-actions.js`, `workers/src/jobs/event-phase.ts`, `web/events/EventPage.tsx` and `web/types.ts`. Remove `GET /events/by-path/:path`, `shortPathSchema` and `RESERVED_EVENT_SLUGS`; move `RESERVED_SHORT_PATHS` and the `admin`/`workers` prefix rule onto `eventSlugSchema`. In `web/events/useEvent.ts`, `/:slug` calls `GET /events/:slug` directly. Notification `path` becomes `/<slug>` per FR-008 (contradicts)
- [X] T086 Flatten the mechanic registry in `api/src/events/mechanics/index.js` to `mechanics = { points }`, `getMechanic(name)` and a matching `mechanicOptions`; remove `mechanic_version` from `event-service.js`, `participation-service.js`, `gate.js` and `admin-event-actions.js` per FR-005 (contradicts)
- [X] T087 Rename `config` → `game_config` in every reference (mechanic `configSchema` consumers, editor descriptors, DTOs, workers, tests). Once `now ≥ starts_at`, the `configure` save rejects any `game_config` or `mechanic` change server-side, and `api/src/admin-event-editor.jsx` shows the rules section read-only per FR-004a, US3/AC4 (partial)
- [X] T088 Merge «Изменить после старта» into one «Настроить»: remove the `override` action, its confirmation diff and reason (`api/src/admin-event-reason.jsx` if nothing else uses it). After the start the server allows prize changes only to raise `price_cap_minor`, raise `quantity` (`remaining` grows by the same amount) or rename; a passed date cannot change; a future date may move anywhere not before now, so `ends_at` = now stops the event. Apply the same rules in the Event `before` hook. A new `ends_at` up to 5 minutes in the past is clamped to `clock_timestamp()` (stop now); the slug is frozen after the start. Eligibility, `gifting_profile_url`, `top_list_size`, title, description and `frontend` stay editable per FR-004, FR-004a, US3/AC4, US3/AC10 (contradicts)
- [X] T089 Flatten `settings`/`limits`: remove their Zod schemas (`join_mode`, `allow_withdraw`, `allow_disqualify`, `participants_per_social`) and editor descriptors; read and write the `gifting_profile_url` and `top_list_size` columns (integer 0..50, 0 hides the top list, editable after the start). Update the event-state DTO in `event-service.js` and the web consumers (`web/events/sections.tsx`, `EventPage.tsx`, `wheel/WheelFrontend.tsx`, `web/types.ts`) per FR-001, FR-027 (contradicts)
- [X] T090 Add `EVENT_TIMEZONE = "Europe/Moscow"` once in `api/src/events/time.js` and once in the workers; replace every `event.timezone` use (`event-service.js`, `participation-service.js`, `locks.js` period key, `award-service.js`, admin) and remove timezone from the admin forms and property config per FR-014 (contradicts)
  - Note: the workers keep no copy of `EVENT_TIMEZONE`. Since this phase they compute neither a period key nor any local time; they compare dates against `clock_timestamp()`, so a copy would be dead code.
- [X] T091 Make `claim_ends_at` the only deadline after the end: the `event-phase` forfeit step runs at `claim_ends_at`, forfeits every `pending_choice | chosen | rejected` award with `forfeit_reason = "claim_expired"`, returns stock, sets `unclaimed_forfeited_at`, and sends no notification. In `award-transitions.js` and the choice route, choosing, changing and re-picking are allowed in `claiming` only; `deliver` requires `now < claim_ends_at`. `forfeit_reason` values are `claim_expired | admin` per FR-033, FR-035, FR-038, FR-047, US2/AC5, US2/AC7 (contradicts)
- [X] T092 (after T093) Simplify award fixing in `workers/src/jobs/event-phase.ts` (and any api twin): every new award is `pending_choice`; drop the draft-choice carry-over and `in_winner_pool`; `event_award_pending` notifications carry `payload: { event_award_id }` per FR-030, US2/AC1 (contradicts)
- [X] T093 Switch event notifications to `payload`: define a Zod/TS shape per notification type; `api/src/events/notify.js` and `api/src/routes/notifications.js` batch-load awards by `payload.event_award_id` and build the same `event` DTO part (title, path, prize_title, reason, can_claim, game_name); a missing award yields no `event` part and no crash; the workers write the same shape per FR-050 (contradicts)
- [X] T094 Add the award action «Аннулировать» (`forfeit`) in `api/src/events/award-service.js` + `api/src/admin-event-actions.js`/`admin-event-resources.js`: non-final status, reason 3 to 300 characters, `status = forfeited`, `forfeit_reason = "admin"`, stock returned under the existing lock, `event_award_forfeited` notification with the reason; the prize never moves per FR-046, FR-033, US4/AC3 (missing)
- [X] T095 Replace the Participant `changeTarget` action with the award action «Сменить профиль Steam» (`changeSteamProfile`): the T081 validator, 409 on a `steam_id` already in the event, updates the participant's `kind_data` and `steam_id` and `target` on all their non-final awards per FR-041, FR-046, US4/AC4 (partial)
- [X] T096 Remove disqualify, reinstate and «Пересчитать победителей»: `disqualify`/`reinstate` in `participation-service.js`, `recalculateWinners` and the prize-moving logic in `award-service.js`, `isVoid`/void marker and «Заблокирован» in `admin-event-queue.jsx`, the participant `status` checks, the admin actions, translations and their tests per FR-018, FR-033, FR-046 (unrequested)
- [X] T097 Remove withdrawing: `POST /events/:slug/withdraw`, `withdraw()`, the web button and texts, and `api/tests/integration/events-withdraw.test.js` per FR-018 (unrequested)
- [X] T098 Remove choosing during the event: `PUT /events/:slug/draft-choice`, `setDraftChoice`, the draft UI in `web/events/sections.tsx`, and `draft_choice` in `web/types.ts` and DTOs per FR-035 (unrequested)
- [X] T099 Remove the manual profile check: `requires_manual_check` in the editor and Zod, `manual_check_*` handling, the `manualCheck` action, the «Нужна проверка профиля» marker, and the «Подарено requires a passed check» rule per FR-028, FR-047 (unrequested)
- [X] T100 Remove the bulk price check: the `checkPrices` admin action and `refreshPrices` in `award-service.js` per FR-046 (unrequested)
- [X] T101 Remove the audit log: `api/src/events/audit.js`, every `writeAudit` call, and the Audit log admin resource per Out of Scope (FR-049 removed) (unrequested)
- [X] T102 Remove email: `notifier.enqueueEmail` and its callers, `workers/src/jobs/event-email.ts`, `eventEmailQueue` in `workers/src/queues.ts`, its scheduler entry in `workers/src/scheduler.ts` and registration in `workers/src/index.ts`, `workers/tests/event-email.test.ts`, the `emailPayload` export in `api/src/events/notify.js`, the `resend` dependency in `workers/package.json` and its lockfile, and the workers' `RESEND_API_KEY`/`EMAIL_FROM` lines in `docker-compose.yml`, `docker-compose.dev.yml`, `docker-compose.local.yml` (`worker-dev`) and `.env.example`. The API service's own Resend lines stay per Out of Scope (FR-052, FR-053 removed) (unrequested)
- [X] T103 Web join and link UI in `web/events/EventPage.tsx` / `sections.tsx` and `wheel/WheelFrontend.tsx`: a non-participant sees «Ссылка на ваш профиль Steam, куда дарить подарок» + «Участвовать» and no spin; inline errors in the `ProfileSocials.tsx` style, including the `/id/` hint; a participant can change the link during `active`; phase texts only for `active` and `claiming`; remove the `join_mode` branches per US1/AC1, US1/AC10, US5/AC4 (missing)
- [X] T104 Update test data and tests: `api/tests/fixtures` and `workers/tests/event-db.ts` give participants `profiles/7656119…` URLs and `steam_id`, not socials; delete the tests of removed features (no skips); add the review-changes Verification cases (join validation and 409 on a shared steamID64; link change during `active` vs after `ends_at`; `game_config` frozen after the start; phase math incl. `starts_at` null; readiness refused vs draft accepted; forfeit at `claim_ends_at` once with stock returned; «Аннулировать»; unknown frontend error state; notification with and without a loadable award). Admin tests in `api/tests/unit/admin-events.test.js` for every action: `changeSteamProfile` (409 and target update), the FR-004a prize limits, passed dates locked, `ends_at` within 5 minutes clamped to now and further in the past refused, slug frozen after the start. Slug reservation cases (a reserved name, `admin-cup`, a duplicate). Rewrite, not delete, `api/tests/integration/events-seed.test.js` (seed per FR-057) and `events-sse-unaffected.test.js` (drop the by-path case) per review-changes Verification, Constitution quality gate (partial)
- [X] T105 Run `npm run lint` in `api/` and `web/`, `tsc` in `web/` and `workers/`, and `make test-all`; fix failures. Check `git diff --ignore-cr-at-eol` and restore CRLF endings on every touched CRLF file. Repeat the T074 review on the new copy: Russian only, plurals from `plural()` per Ground rules, FR-055 (partial)
- [X] T106 Run the manual scenarios in `specs/014-events-platform/quickstart.md` against `make local` (Playwright MCP on `localhost:3006`), note whether a spin result shows within 5 s (SC-007), and record the results under this task per quickstart (partial)
  - Results (2026-12-15, `make local` rebuilt on this branch, Playwright on `localhost:3006`, users qa_alice / qa_bob / qa_carol; short dates: start +1 min, end +6 min, «Получить приз до» +12 min):
    - 1.1 to 1.7 pass. Setting a start on the unready seed names the missing end, «Получить приз до», «Зарегистрирован до» and the gifting link. Out-of-order dates are refused. The event went live by itself at `starts_at` (404 before, wheel after). After the start, forged `game_config`, a lower cap, moving `starts_at` and renaming the slug were refused, while a higher cap and a top list of 5 saved. An unknown `frontend` showed «Оформление события не найдено» plus `console.error`. Unknown paths show «Не найдено».
    - Deviation: step 1.4 used «Зарегистрирован до» = yesterday, not tomorrow, so that qa_bob (registered today) is the "too late" user.
    - 2.1 to 2.10 pass. The `/id/` link shows the hint inline. A `profiles/` link without a scheme and with a trailing slash is normalised. **SC-007: the spin result showed in 3.6 s** (limit 5 s). The second spin got 429 with a countdown to 00:00 MSK. qa_carol with qa_alice's link got 409, and the profile qa_alice had released could be used. qa_bob gets the Russian reason and 403. A guest gets 401.
    - 2.6 (replay by key) was not repeated by hand; `events-play`/`events-concurrency` cover it.
    - 3.1 to 3.8 pass. Points were raised in the DB. The fix at `ends_at` gave qa_alice the top prize and qa_carol the 5 € milestone, both `pending_choice`, with «Администрация» notifications linking to `/winter-sale-2026`. A link change during claiming got 410. Over the cap got «Игра стоит 9,69 €, лимит — 6 €» (live Steam price). «Отклонить», re-pick, «Сменить профиль Steam» (409 to qa_carol's profile, then a fresh one), «Подарено» (final; a later «Аннулировать» was refused) and «Аннулировать» on qa_carol's award all behaved as expected. At `claim_ends_at` the job set `unclaimed_forfeited_at` and the event became 404.
    - **Found and fixed:** the rejection notification lost its reason once the user re-picked, because the DTO read the award's reason, which a re-pick clears. The reason is now stored in the rejected and forfeited payloads (`notificationPayloadSchemas`, `notify.js`, `routes/notifications.js`; data-model and contract updated; tests added).
    - 4 and 5 were not run by hand; `events-concurrency` (hard stop) and `events-admin` (stop-now clamp) cover them. 6 passes: a guest on `/api/v1/events` gets 401.
    - SC-003 audit (scenario 7) after the run: 0 rows from both queries.
- [X] T107 Update the docs through the `/docs` skill only: `CLAUDE.md` events-platform row (no `event-email` job, slug addressing, `frontend` registry), `docs/api.md` (routes, schema, notification `payload`), `docs/infra.md` (drop `event-email` and the workers' Resend env), `docs/web.md` (front-end registry by name, `/:slug`), `docs/testing.md` (eligibility cases) per T077 follow-up (partial)
- [X] T108 Add the SC-003 action-log audit: a documented SQL query (in `quickstart.md` or `docs/api.md` via `/docs`) that lists any participant with more than `per_period` actions in one `period_key` and any action with `created_at ≥ ends_at`; run it after the quickstart scenarios per SC-003 (missing)
