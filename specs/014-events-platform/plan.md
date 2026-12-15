# Implementation Plan: Events platform («События») with a points system

> **Revised 2026-12-15** for the review of PR #182 and the scope cut ([review-changes.md](./review-changes.md)). [technical-constraints.md](./technical-constraints.md) and [research.md](./research.md) are kept as history; where they differ from this plan, the spec, the data model or the contracts, those win.

**Branch**: `014-events-platform` | **Date**: 2026-12-13, revised 2026-12-15 | **Spec**: [spec.md](./spec.md)

**Input**: the feature spec in `specs/014-events-platform/spec.md`, the technical input in [technical-constraints.md](./technical-constraints.md) as revised by [review-changes.md](./review-changes.md), and [research.md](./research.md) for the mechanisms that still apply (R1–R6, R8, R11, R13, R15).

## Summary

A reusable events platform with one mechanic, `points`:

- **Platform core**: events, phases, eligibility, participants, an action log, prizes by kind, and awards.
- **How users earn points**: a limited number of actions per calendar day, each scored by a weighted random draw. Points turn into prizes through milestones and top places.
- **Prize kind**: `steam_gift` only. The user names a Steam store game, which is price-checked in EUR on save.
- **Joining**: the user submits a `steamcommunity.com/profiles/<steamID64>` link; one Steam account per event, enforced by a unique index.
- **Phases**: draft (until `starts_at`) → active → claiming (until `claim_ends_at`) → hidden. No status, no publish step: an event goes live at `starts_at`, so every save that sets it runs a readiness check.
- **Delivery**: manual, by the admin, through an award queue in AdminJS: «Подарено», «Отклонить», «Аннулировать», «Сменить профиль Steam».
- **First event**: `winter-sale-2026`, seeded as a draft with no dates, front end `winter-wheel`, at `/winter-sale-2026`.
- **Correctness comes from Postgres alone**:
  - the phase is checked again against the database clock inside every write
  - per-participant advisory locks
  - idempotency keys
  - atomic stock updates
  - end-of-phase worker steps guarded by markers

  Redis holds nothing that decides a prize.

## Technical Context

**Language/Version**: Node.js (ESM, JavaScript) for `api/`; TypeScript for `workers/`; React 18 and TypeScript (Vite) for `web/`.

**Primary Dependencies**:
- Already in the project: Express 4, Prisma 6, Zod 3, AdminJS 7 (`@adminjs/prisma`), express-rate-limit, BullMQ 5 (workers).
- No new dependency. (`resend` in `workers/` is removed with email.)

**Storage**: PostgreSQL through Prisma; one migration `add_events_platform`. Redis is used only by BullMQ and sessions (unchanged).

**Testing**: Vitest + Supertest (API, against a test database, sequential), Vitest (workers, web).

**Target Platform**: Linux server in Docker (api, workers, nginx, postgres, redis); modern browsers.

**Project Type**: Web application. Separate `api/`, `workers/` and `web/` packages.

**Performance Goals**: an action's result is shown within 5 s (SC-007). The admin handles one award in under 2 minutes (SC-008).

**Constraints**:
- server clock only, with a hard stop at `ends_at`; Moscow time as one constant
- no IP storage
- Russian UI
- soft-delete only
- the AdminJS crash-on-error caveat
- `/api/v1/events` (exact path) stays the SSE stream (R1)
- in-app notifications only; no email, no audit log

**Scale/Scope**:
- tens of participants per event
- a few events a year, several possibly at once
- 5 new tables and 1 added column (`notifications.payload`)

## Constitution Check

*Gate before Phase 0, re-checked after Phase 1 design. The result is the same both times.*

| Principle / gate | Status | How the design complies |
|---|---|---|
| I. Session auth only | PASS | Every event route uses `requireAuth` (session). No tokens are stored on the client. Idempotency keys are per request, not auth. |
| II. Russian UI | PASS | All messages, notifications and admin errors are in Russian. The existing plural helper `web/utils/plural.ts` (`plural(count, forms)`) gains `POINT_FORMS` (очко/очка/очков) and `ATTEMPT_FORMS` (попытка/попытки/попыток). |
| III. Soft-delete & data preservation | PASS | No delete path exists in any event table; removed prizes are retired (`retired_at`), never deleted. FKs to `users` are `Restrict`. Events are never deleted and cannot be cancelled; an event is stopped by moving its end. Awards end as forfeited, never deleted. Notifications keep their existing 14-day TTL; `payload` has no FK, so cleanup is unaffected and a notification whose award is missing still renders. The tables the review drops were never applied outside local DBs (the migration is edited in place), so no stored row is lost. No media is involved. |
| IV. Prisma + Zod | PASS, with justified raw SQL | Every `jsonb` column and every request body (including the Steam link, `steamProfileBodySchema`) is validated by a Zod schema in `helpers/validation.js`. Raw SQL is limited to `api/src/events/locks.js` and `workers/src/helpers/event-locks.ts`: advisory locks and the `clock_timestamp()`/Moscow-date query. Everything else, including ranking, uses Prisma. See Complexity Tracking. |
| V. Optimistic UI + rollback | PASS | Points and prizes are deliberately not optimistic. §V binds only the mutations the design treats as optimistic, and the wheel animates until the server result arrives. |
| VI. Design-first | PASS | `getPhase(event, now)` takes the time as a parameter because the database clock is passed in by design (R3), not as a test seam. Mechanics and prize kinds are modules because the spec requires new ones without core changes. |
| VII. Minimal comments | PASS | Comments are only for the non-obvious (lock keys, the R1 path overlap, why stock falls back). |
| Admin safety | PASS | Every custom action (`configure`, `queue`, `deliver`, `reject`, `forfeit`, `changeSteamProfile`) is wrapped and unit-tested (`admin-events.test.js`). |
| Rate-limit auth states | PASS | `eventLimiter` is tested for both a guest (`401`) and a logged-in user (`429` after the limit) (R13). |
| SSE provider order | PASS | The event page consumes no SSE. Notifications for the new types arrive through the existing `NotificationsProvider` under `SSEProvider`. |
| Test isolation | PASS | `cleanDb` gains the event tables, children first, and keeps the system account. No parallelism. |
| Documentation discipline | PASS | `CLAUDE.md` and `docs/*.md` are updated only through `/docs` at the end of implementation. The SPECKIT block is not edited by this command (see Completion notes). |

## Project Structure

### Documentation (this feature)

```text
specs/014-events-platform/
├── input.md                  # the user's prompt, verbatim
├── spec.md                   # product spec (/speckit-specify)
├── technical-constraints.md  # original technical input (history; revised by review-changes.md)
├── review-changes.md         # 2026-12-15 review and scope cut (+ .ru.md)
├── plan.md                   # this file
├── research.md               # Phase 0
├── data-model.md             # Phase 1
├── quickstart.md             # Phase 1
├── contracts/
│   ├── events-api.md
│   ├── admin-and-jobs.md
│   └── eligibility-cases.json   # shared API/worker eligibility cases (R8)
├── checklists/requirements.md
└── tasks.md                  # Phases 1–9 original build; Phase 10 the review changes
```

### Source Code (repository root)

```text
api/
├── prisma/
│   ├── schema.prisma                         # 5 models + Notification.payload + User back-relations
│   └── migrations/<ts>_add_events_platform/  # tables, system account, seeded draft event
├── src/
│   ├── app.js                                # eventLimiter (R13)
│   ├── admin.js, admin-event-resources.js    # Event/Prize/Participant/Action/Award resources
│   ├── admin-event-actions.js                # configure/queue/deliver/reject/forfeit/changeSteamProfile
│   ├── admin-event-editor.jsx                # one editor «Настроить», descriptor-driven (R11); rules read-only after the start
│   ├── events/
│   │   ├── gate.js                           # getPhase, requireEventPhase, date/readiness/after-start validation
│   │   ├── eligibility.js                    # registered_before + min_shouts → reasons
│   │   ├── time.js                           # EVENT_TIMEZONE = "Europe/Moscow"
│   │   ├── frontends.js                      # FRONTENDS = ["winter-wheel"]
│   │   ├── locks.js                          # advisory locks + db clock/period query (R2, R3)
│   │   ├── event-service.js                  # load + cache by slug, publicView, top list, page state
│   │   ├── participation-service.js          # only writer of participants/actions: join (Steam link), change link, act
│   │   ├── award-service.js                  # only writer of awards/remaining: choose, deliver, reject, forfeit, change target
│   │   ├── award-transitions.js              # allowed transitions, the only place they are listed
│   │   ├── notify.js                         # notification rows (system account), payload { event_award_id }
│   │   ├── mechanics/index.js, points.js     # flat registry getMechanic(name) + points mechanic
│   │   └── prize-kinds/index.js, steam-gift.js
│   ├── helpers/
│   │   ├── steam.js                          # extracted appdetails fetch; the proxy route uses it (R5)
│   │   ├── steam-store-url.js                # store URL → app id (R6)
│   │   ├── socials.js                        # Steam link validation reused for the event join link
│   │   ├── system-user.js                    # SYSTEM_USER_ID
│   │   └── validation.js                     # event schemas
│   └── routes/
│       ├── events.js                         # thin HTTP (contracts/events-api.md)
│       ├── index.js                          # mount; proxy route uses helpers/steam.js
│       ├── notifications.js                  # DTO gains `event` for event_* types, loaded via payload
│       ├── search.js, users.js               # exclude the system account
└── tests/
    ├── helpers.js                            # cleanDb: event tables, keep the system account
    ├── fixtures/index.js                     # createEvent, createParticipant, fakeSteamPrice
    ├── unit/  gate, eligibility (cases JSON), points mechanic, steam-store-url, award-transitions, admin-events
    └── integration/  events-play, events-choice, events-admin, events-concurrency, events-seed, events-sse-unaffected

workers/
├── src/
│   ├── queues.ts, scheduler.ts, index.ts     # event-phase (every minute)
│   ├── jobs/event-phase.ts                   # fix awards at ends_at, forfeit unclaimed at claim_ends_at
│   └── helpers/event-eligibility.ts, event-locks.ts, system-user.ts, Moscow-time constant
└── tests/ event-phase.test.ts, event-eligibility.test.ts

web/
├── hooks/useRoute.ts, useRoute.test.ts        # /events/:slug and /:slug routes; the test lives next to the hook, as today
├── events/
│   ├── frontends.ts                           # frontend name → lazy component; unknown name → error state
│   ├── EventPage.tsx                          # generic page: Steam-link join form, state, eligibility reasons, top list, awards, choice form
│   ├── useEvent.ts                            # fetch/act/choose; 410 → refetch; clock offset
│   └── wheel/WheelFrontend.tsx, WheelSpinner.tsx
├── components/NotificationDropdown.tsx        # event_* types
├── App.tsx                                    # route branches
├── types.ts, utils/plural.ts                  # plural.ts exists: add POINT_FORMS, ATTEMPT_FORMS
└── tests/unit/ plural (extend the existing test), wheel slice maths, frontend-list drift
```

**Structure Decision**: these are the existing `api/`, `workers/` and `web/` packages. The new code goes into a feature folder, `api/src/events/`, because the platform has its own services, gate and registries. That follows the constraints' module boundaries rather than spreading the code across `helpers/`. Route, admin and validation files follow the repo's existing places.

## Phase 0 and Phase 1 outputs

- [research.md](./research.md): R1 to R16. Still applies: R1 (SSE path), R2 (participant lock), R3 (database clock), R4 (idempotency), R5 (EUR price), R6 (store URL), R8 (eligibility in the worker), R11 (admin form), R13 (rate limiting), R15 (caching). Superseded by review-changes: R7 (Steam key → `steam_id` from the `profiles/` link), R9 (notification FK → `payload`), R10 (email, removed), R12 (short paths → slug + `frontend`), R14 (seed), R16 (mechanic versions, removed).
- [review-changes.md](./review-changes.md): the 2026-12-15 decisions.
- [data-model.md](./data-model.md): 5 tables, 1 added column, validation, transitions, derived values.
- [contracts/events-api.md](./contracts/events-api.md), [contracts/admin-and-jobs.md](./contracts/admin-and-jobs.md), [contracts/eligibility-cases.json](./contracts/eligibility-cases.json).
- [quickstart.md](./quickstart.md).

## Complexity Tracking

| Violation | Why Needed | Simpler Alternative Rejected Because |
|---|---|---|
| Raw SQL: advisory locks (`pg_advisory_xact_lock`) | One writer per participant, and the event-fix lock that makes award fixing wait for in-flight actions (R2). One participant per Steam account is a unique index, not a lock | `SELECT … FOR UPDATE` cannot lock a row that does not exist yet. Serializable isolation needs retry loops on every write |
| Raw SQL: `SELECT clock_timestamp(), (clock_timestamp() AT TIME ZONE 'Europe/Moscow')::date` | The hard stop and the calendar day must use the database clock, in the same statement (R3, FR-013) | The Node clock is a second clock next to the one the transaction commits under, and DST maths would be hand-written |
| A second eligibility implementation (TS worker) | The worker fixes awards and shares only the database contract with the API (R8) | An internal API call from the worker adds an auth surface and makes award fixing depend on the API being up. Both versions are pinned to `eligibility-cases.json` |

## Deviations from technical-constraints.md

The 2026-12-15 review ([review-changes.md](./review-changes.md), R1–R15 and S1–S12) replaces most of the earlier deviation list. What still stands:

1. **Participant lock**: an advisory lock instead of `SELECT … FOR UPDATE` (R2).
2. **Ranking tie-break column**: `event_participants.reached_points_at`, so ties are decided without scanning the log (FR-030).
3. **Stock fallback**: a participant whose limited milestone prize ran out falls to the next lower milestone with stock (FR-030), as confirmed by the user.
4. **No `max_awards_per_user`**: one award per participant is a fixed rule (FR-030).
5. **Clock and lock order**: locks first, then `clock_timestamp()`, then the idempotency lookup, then the phase check, so a request that waited on a lock past `ends_at` is refused.
6. **Bookkeeping columns**: `forfeit_reason` (`claim_expired | admin`) and `event_prizes.retired_at`.
