# Implementation Plan: Events («События») with a points mechanic

**Branch**: `014-events-platform` | **Date**: 2026-12-13, consolidated 2026-12-16 | **Spec**: [spec.md](./spec.md)

**Input**: the spec, the data model, the contracts. [technical-constraints.md](./technical-constraints.md) and [research.md](./research.md) are the original technical input, kept as history; only these research mechanisms still apply: R1 (the API prefix beside the SSE stream), R2's two advisory locks (per participant; event-fix shared/exclusive), R3 (DB clock and period key), R4 (idempotency keys), R6's store-link parsing (no fetch), and R13 (rate limiting). Everything else in research.md (price lookups, prize kinds, recalculation, short paths, cache-by-path) is superseded by this plan and the spec.

## Summary

Rare, time-boxed events whose rewards are Steam games gifted by the admin, built as a **shell** plus **mechanics**:

- **Shell** (`api/src/events/`): events, participants, awards; phases from three dates; eligibility; joining with a Steam `profiles/` link (unique per event); award choice by Steam store link (no price check; the admin checks by hand); the admin queue (the admin closes what is left by hand; no automatic forfeits); notifications; page frame; front-end selection.
- **Points mechanic** (`api/src/events/mechanics/points/`): daily plays scored by a weighted draw; rewards by milestone or place, held in `game_config`; its own tables `event_points_scores` and `event_points_spins`; its endpoint `POST /act`; its page state, default page, admin form and read-only views; `computeAwards`.
- **Front end** `winter-wheel`: a skin of the points mechanic, at `/winter-sale-2026`.
- **Phases**: draft → active → claiming (`claim_ends_at`, «Выбрать игру до») → delivering (read-only while any award is open) → hidden. No status, no publish, no cancel.
- **Correctness from Postgres alone**: the phase re-checked against the DB clock inside every write; advisory locks (event-fix shared/exclusive, per participant); idempotency keys; unique indexes; the worker's one step guarded by its marker. Redis decides nothing.

## Technical Context

**Language/Version**: Node.js ESM (`api/`), TypeScript (`workers/`), React 18 + TypeScript + Vite (`web/`).

**Primary Dependencies**: Express 4, Prisma 6, Zod 3, AdminJS 7, express-rate-limit, BullMQ 5. No new dependency.

**Storage**: PostgreSQL via Prisma, one migration `add_events_platform` (edited in place; never applied outside local DBs). Redis only for BullMQ and sessions.

**Testing**: Vitest + Supertest against a test DB, sequential (API); Vitest (workers, web).

**Target Platform**: Linux, Docker (api, workers, nginx, postgres, redis); modern browsers.

**Project Type**: web application, separate `api/`, `workers/`, `web/` packages.

**Performance Goals**: a play's result within 5 s (SC-007); one queued award in under 2 minutes of admin time (SC-008).

**Constraints**: server clock only, hard stop at `ends_at`; Moscow time as one constant, also for admin dates; no IP storage; Russian UI; soft-delete only; the AdminJS crash caveat; `/api/v1/events` (exact path) stays the SSE stream; in-app notifications only.

**Scale/Scope**: tens of participants per event, a few events a year. 5 new tables, 2 enums, 1 added column.

## Constitution Check

*Gate before design, re-checked after; same result.*

| Principle / gate | Status | How the design complies |
|---|---|---|
| I. Session auth only | PASS | Every event route uses `requireAuth`. Idempotency keys are per request, not auth. |
| II. Russian UI | PASS | All messages, notifications and admin texts in Russian; `POINT_FORMS`, `ATTEMPT_FORMS` in `web/utils/plural.ts`. |
| III. Soft-delete & data preservation | PASS | No delete path in any event table; FKs to `users` are `Restrict`; events are never deleted or cancelled; awards end as delivered or forfeited, only by the admin. `payload` has no FK, so notification cleanup is unaffected. No media. |
| IV. Prisma + Zod | PASS, justified raw SQL | Every `jsonb` column and body goes through Zod. Raw SQL only for advisory locks and the DB clock (`api/src/events/locks.js`, `workers/src/helpers/event-locks.ts`). |
| V. Optimistic UI + rollback | PASS (justified deviation) | Plays and award choices are not optimistic. A play's result is a server-side random draw, so there is no value to show before the answer; the wheel animates until it arrives. An award choice is validated by the server (phase, eligibility, link). Likes, votes and deletes, which the principle targets, are untouched. |
| VI. Design-first | PASS | The shell–mechanic boundary follows the product (next mechanic is new code beside this one). `getPhase(event, now)` takes the DB clock by design. No registry exists without a real second entry in view, except the mechanic registry, which is the product's extension point. |
| VII. Minimal comments | PASS | Comments only for lock keys, the SSE path overlap, the clock order. |
| Admin safety | PASS | Every custom action wrapped and unit-tested. |
| Rate-limit auth states | PASS | `eventLimiter` tested as guest (401) and user (429). |
| SSE provider order | PASS | The event page consumes no SSE; event notifications use the existing provider. |
| Test isolation | PASS | `cleanDb` gains the event tables (children first) and keeps the system account. |
| Documentation discipline | PASS | `CLAUDE.md` and `docs/*.md` only through `/docs`. |

## Project Structure

### Documentation

```text
specs/014-events-platform/
├── input.md                    # the user's prompt, verbatim
├── spec.md                     # the end state
├── plan.md                     # this file
├── data-model.md
├── quickstart.md
├── contracts/
│   ├── mechanic-interface.md   # the shell–mechanic boundary
│   ├── events-api.md
│   ├── admin-and-jobs.md
│   ├── eligibility-cases.json  # eligibility cases (API)
│   └── points-awards-cases.json# computeAwards cases, shared by API and workers
├── review-changes.md, review-changes-2.md (+ .ru.md)   # how the decisions were reached
├── technical-constraints.md, research.md               # original input, history
├── checklists/requirements.md
└── tasks.md                    # remaining work; finished work is in git history
```

### Source code

```text
api/
├── prisma/schema.prisma, migrations/<ts>_add_events_platform/
├── src/
│   ├── admin-event-resources.js       # Event, Participant, Award + mechanic resources; before hook
│   ├── admin-event-actions.js         # configure, queue, deliver, reject, forfeit, changeSteamProfile
│   ├── admin-event-editor.jsx         # «Настроить», descriptor-driven
│   ├── admin-event-queue.jsx, admin-event-reason.jsx, admin-date-msk.jsx   # МСК date field
│   ├── events/
│   │   ├── gate.js                    # getPhase, requireEventPhase, requirePhase, date/readiness/after-start
│   │   ├── eligibility.js
│   │   ├── time.js                    # EVENT_TIMEZONE
│   │   ├── frontends.js               # FRONTENDS { name: mechanic }
│   │   ├── locks.js                   # advisory locks, DB clock
│   │   ├── play.js                    # withPlayTx
│   │   ├── event-service.js           # cached load by slug (with open_awards), page state (shell + game)
│   │   ├── participation-service.js   # join (+ onJoin), change Steam link
│   │   ├── award-service.js           # choose, deliver, reject, forfeit, change Steam link
│   │   ├── award-transitions.js       # transitions and canChoose
│   │   ├── rewards.js                 # rewardBaseSchema, award DTO, EVENT_CURRENCY, store link → choice, money format
│   │   ├── notify.js
│   │   └── mechanics/
│   │       ├── index.js               # registry
│   │       └── points/                # index.js, config.js, router.js, service.js (spins, scores, ranking), awards.js, admin.js
│   ├── helpers/ steam-store-url.js, socials.js, system-user.js, validation.js
│   └── routes/ events.js (shell routes + mechanic routers), notifications.js, search.js, users.js
└── tests/ helpers.js, fixtures/, unit/, integration/

workers/
├── src/jobs/event-phase.ts            # fix awards (the only step; no forfeits)
├── src/mechanics/points.ts            # computeAwards (TS copy)
├── src/helpers/event-locks.ts, system-user.ts
└── tests/ event-phase.test.ts, points-awards.test.ts

web/
├── hooks/useRoute.ts                  # /events/:slug and /:slug
├── events/
│   ├── EventPage.tsx                  # login prompt, not found, mechanic default page or front end
│   ├── useEvent.ts                    # page state, join, link, choice; mechanic calls (act)
│   ├── frontends.ts                   # { name: { mechanic, component } }
│   ├── sections.tsx                   # shell sections: header, eligibility, Steam profile, awards, safety note
│   └── mechanics/points/              # PointsPage (default), progress, top list, action status, types
│       └── wheel/                     # the winter-wheel front end
├── components/NotificationDropdown.tsx
└── types.ts
```

## Complexity Tracking

| Violation | Why needed | Simpler alternative rejected because |
|---|---|---|
| Raw SQL: advisory locks | One writer per participant, and award fixing that waits for plays in flight; a row that does not exist yet cannot be locked with `FOR UPDATE` | Serializable isolation needs retry loops on every write |
| Raw SQL: `clock_timestamp()` and the Moscow date | The hard stop and the calendar day use the DB clock in one statement | The Node clock is a second clock beside the commit clock |
| A TS copy of `computeAwards` in workers | The worker fixes awards and shares only the database with the API; both copies are pinned to `points-awards-cases.json` | An API call from the worker adds an auth surface and makes fixing depend on the API being up |
| A mechanic registry with one entry | It is the product's extension point: the next mechanic is planned, and the boundary keeps points out of the shell | Folding points into the shell is what the reviews rejected |
