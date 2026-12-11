# Implementation Plan: Winter Sale Wheel («Зимнее колесо»)

**Branch**: `013-winter-sale-wheel` | **Date**: 2026-12-02 | **Spec**: [spec.md](./spec.md)

**Input**: Feature specification from `/specs/013-winter-sale-wheel/spec.md`, plus the design doc https://claude.ai/artifact/GcYk4iYy4j7rwYjLkgDf3m

## Summary

A time-boxed event for the Steam Winter Sale (17 Dec 2026 – 4 Jan 2027). Each eligible logged-in user spins a server-decided wheel once per Moscow day. Points accumulate on a three-milestone bar (5 / 15 / 30 €), and every participant gets one manually gifted Steam game at the highest tier reached. The top scorer gets a game up to 100 € instead.

The technical approach adds to the existing stack and changes as little as possible:

- **API**: a new route file, `routes/campaigns.js`.
- **Database**: one additive Prisma migration with ten new tables and seeded event data. Its only change to an existing table makes `notifications.actor_id` nullable.
- **Database rules for fairness**: the critical rules live in database constraints: one spin per user per day, one claim per user, one participant per Steam account.
- **Background job**: a single idempotent BullMQ job, `campaign-tick`, every 5 minutes for lock, close and scheduled emails.
- **Admin**: AdminJS resources and actions for the gifting queue and approvals.
- **Email**: Resend alerts to `CAMPAIGN_ALERT_EMAIL`.
- **Web**: a `/wheel` page behind login.

## Technical Context

**Language/Version**: Node.js (ESM JavaScript) for the API; TypeScript for the workers (run via `tsx`) and the web app (React 18 + Vite)

**Primary Dependencies**: Express, Prisma 6, Zod, express-rate-limit, AdminJS (`@adminjs/prisma`), BullMQ + Redis, Resend (API today, **newly added to workers**), Node `crypto`

**Storage**: PostgreSQL via Prisma. Ten new tables (see [data-model.md](./data-model.md)), and `notifications.actor_id` becomes nullable. Raw SQL only inside the migration, for seeding.

**Testing**: API: Vitest + Supertest integration tests in `api/tests/integration`, run sequentially. Workers: Vitest in `workers/tests`. Web: Vitest unit tests in `web/tests/unit`.

**Target Platform**: Linux server (Docker Compose: api, workers, web/nginx, postgres, redis); modern desktop and mobile browsers, including iOS Safari

**Project Type**: Web application (API + workers + SPA + admin panel)

**Performance Goals**:
- The spin round-trip, from press to result, stays under 5 s, with the server portion under 300 ms (SC-007).
- `GET /wheel` serves the leaderboard from a ≤30 s in-process cache.

**Constraints**:
- Moscow-time day boundaries (R1).
- The per-event limits (spins per day, claims per player, accounts per Steam account) must hold under concurrency. They are event settings, enforced by the API under per-player advisory locks (R14).
- Results are committed before the response.
- The user's URL is never fetched (no SSRF).
- No hard deletes.
- Any error in an admin handler must be caught.
- Email failures must not block any action.

**Scale/Scope**:
- 20–50 participants and at most 17 spins each, so under 1,000 spin rows in the event.
- About 50 claims, one event.
- The 3–4 Jan admin delivery window is about 45 hours.

All Technical Context items are resolved in [research.md](./research.md); none remain marked NEEDS CLARIFICATION.

## Constitution Check

*GATE: Must pass before Phase 0 research. Re-checked after Phase 1 design (below).*

| Principle / Gate | Status | How the design complies |
|---|---|---|
| I. Session auth only | ✅ | All wheel endpoints use `requireAuth` plus the session user. No tokens and no localStorage auth. Guests get 401 |
| II. Russian UI | ✅ | All new copy is in Russian: page, errors, notifications, emails, toast, AdminJS action labels. A plural helper produces «очко/очка/очков» |
| III. Soft-delete & data preservation | ✅ | No delete paths on any wheel table. FKs to `users` are `Restrict`. A ban "voids" a claim by derivation, not by writing, so an unban restores it (R8). Notifications keep the existing 14-day TTL exemption. No media is involved |
| IV. Prisma + Zod | ✅ | All runtime access goes through Prisma, with sums via `groupBy`. Raw SQL appears only in the migration, for seeding the agreed event data. The new Zod schemas live in `helpers/validation.js`. The backend is authoritative, and the web URL check is a secondary guard |
| V. Optimistic UI with rollback | ✅ (N/A by design) | The spin is deliberately **not** optimistic: the server decides the result (FR-016). The claim form waits for the server. No optimistic mutation is introduced, so no rollback path is owed |
| VI. Design-first, tests second | ✅ | The claim state machine is one helper because the domain needs a single authority, not for tests. The tick job is shaped for idempotency and catch-up, not for test seams. Time is read via `new Date()`, and tests shift event rows rather than injecting clocks |
| VII. Minimal comments | ✅ | Comments are limited to invariants: why the day is Moscow time, why weights are integers, why the ban is derived, and why the lock/close guards are `WHERE … IS NULL` |
| Test isolation (sequential) | ✅ | New test files follow existing fixtures. No shared mutable state |
| Env-driven config | ✅ | `CAMPAIGN_ALERT_EMAIL` and `RESEND_API_KEY` come from the environment. Event dates and odds are data rows, not constants |
| Rate-limit both auth states | ✅ | `/api/v1/wheel/spin` and `/wheel/claim` get the `perUserKey` limiter, which falls back to IP. Tests cover authenticated and unauthenticated (401) paths |
| Admin safety | ✅ | Every custom AdminJS handler uses try/catch with a notice and has integration tests before deploy (R13) |
| SSE provider order | ✅ | `campaign_jackpot` is consumed inside the existing `SSEContext`. The provider tree is unchanged |
| Docs only via `/docs` | ✅ (tracked) | Updates to `docs/api.md`, `docs/web.md` and `docs/infra.md` (new routes, env var, job, notification types) and the `CLAUDE.md` plan pointer are done through the `/docs` skill, not by direct edits |

**Result**: PASS, with no violations, so Complexity Tracking stays empty.

**Post-design re-check (after Phase 1)**: PASS. The data model adds no delete paths. The only change to an existing table relaxes a constraint (`actor_id` nullable), and the notifications API and web were reviewed for `actor: null` handling. The contracts keep validation in Zod. The admin actions are all guarded.

## Project Structure

### Documentation (this feature)

```text
specs/013-winter-sale-wheel/
├── plan.md              # This file
├── research.md          # Phase 0: decisions R1–R16
├── data-model.md        # Phase 1: tables, constraints, claim state machine
├── quickstart.md        # Phase 1: run + validation guide
├── contracts/
│   ├── wheel-api.md     # User REST endpoints, SSE event, notification types, socials hook
│   └── admin-and-jobs.md# AdminJS actions, campaign-tick job, emails
├── checklists/
│   └── requirements.md  # Spec quality checklist (from /speckit-specify)
└── tasks.md             # Phase 2 (/speckit-tasks; not created here)
```

### Source Code (repository root)

```text
api/
├── prisma/
│   ├── schema.prisma                       # + 10 models, User back-relations, Notification.actor_id optional
│   └── migrations/<ts>_add_winter_wheel/   # create tables + constraints, relax actor_id, seed event/outcomes/tiers
├── src/
│   ├── routes/
│   │   ├── wheel.js                        # NEW: GET /wheel, POST /wheel/spin, PUT /wheel/claim
│   │   ├── index.js                        # mount campaignsRouter
│   │   ├── socials.js                      # steam change → change request + alerts (R6)
│   │   └── notifications.js                # actor: null for wheel types (R10)
│   ├── helpers/
│   │   ├── wheel.js                        # NEW: Moscow day, weighted pick, eligibility, points/rank, leaderboard cache
│   │   ├── wheel-claims.js                 # NEW: claim state machine (single authority, FR-022)
│   │   ├── wheel-eligibility.js            # NEW: eligibility rules + reasons (FR-005, FR-006)
│   │   ├── steam-key.js                    # NEW: steamID64 resolution for one-account-per-event (R5)
│   │   ├── wheel-audit.js                  # NEW: append-only audit writer (FR-036)
│   │   ├── steam-price.js                  # NEW: EUR appdetails lookup by app id (R12)
│   │   └── validation.js                   # + wheelClaimSchema (store URL)
│   ├── email.js                            # + sendCampaignAdminAlert, sendCampaignUserEmail
│   ├── sse.js                              # (unchanged API; broadcast 'campaign_jackpot')
│   ├── app.js                              # + perUserKey limiter on /api/v1/wheel/spin and /wheel/claim
│   ├── admin.js                            # + wheel resources, claim/approval/flag actions, «Колесо» page
│   ├── admin-campaign-actions.js              # NEW: AdminJS wheel action handlers (try/catch, audit)
│   └── admin-wheel.jsx                     # NEW: overview component
└── tests/
    ├── fixtures/index.js                   # + createWheelFixture (shifts the seeded event)
    ├── unit/wheel-helpers.test.js          # NEW
    ├── unit/steam-price.test.js            # NEW
    ├── unit/steam-key.test.js              # NEW
    └── integration/
    ├── wheel.test.js                       # NEW: spin/claim/eligibility/concurrency/rate-limit states
    ├── wheel-admin.test.js                 # NEW: admin actions, transitions, audit, settings lock
    ├── socials.test.js                     # + steam change during event
    └── notifications.test.js               # + actor null wheel types

workers/
├── package.json                            # + resend
├── src/
│   ├── queues.ts / scheduler.ts / index.ts # + campaign-tick (*/5)
│   ├── jobs/campaign-tick.ts                  # NEW: lock, close, scheduled mails, timing flags
│   └── helpers/wheel-mail.ts               # NEW: Resend admin mail, «[Колесо]» subjects
└── tests/campaign-tick.test.ts                # NEW

web/
├── hooks/useRoute.ts                       # + /wheel
├── App.tsx                                 # + WheelPage route
├── components/
│   ├── WheelPage.tsx                       # NEW: page shell, eligibility notice, official gifter notice
│   ├── WheelSpinner.tsx                    # NEW: SVG wheel, CSS rotation to server outcome
│   ├── WheelProgress.tsx                   # NEW: 3-milestone bar
│   ├── WheelClaimForm.tsx                  # NEW
│   ├── WheelLeaderboard.tsx / WheelHistory.tsx  # NEW
│   ├── Header.tsx                          # + link when event active & logged in
│   └── NotificationDropdown.tsx            # + system (actor-less) wheel notices
├── context/SSEContext.tsx                  # + 'campaign_jackpot' in ALL_EVENTS
├── components/JackpotToast.tsx             # NEW: subscribes via SSE context, renders its own toast
├── utils/plural.ts                         # + pluralPoints (очко/очка/очков)
├── types.ts                                # + wheel DTO types, notification actor nullable
└── tests/unit/wheel*.test.ts               # NEW: plural helper, progress maths, URL guard
```

**Structure Decision**: This is the existing web-application layout: `api/` (Express + Prisma + AdminJS), `workers/` (BullMQ) and `web/` (React SPA). No new project or package is added. Workers only gain the `resend` dependency.

## Delivery order (input for /speckit-tasks)

1. Migration and schema, with the seeded event (blocks everything else).
2. API: helpers, `wheel.js` routes, rate limiter, Zod schema, and tests (US1, US4).
3. Claim flow, the state machine, the socials hook, user emails, and the notifications `actor: null` change (US2).
4. Workers: `campaign-tick` lock, close and scheduled mails, and tests (US2, US6).
5. AdminJS resources, actions, the overview page, and tests (US3).
6. Web: `/wheel` page, header link, SSE jackpot toast, notifications rendering (US1, US2, US5).
7. Docs via `/docs`, env vars in Compose files, and the pre-launch operational checks (quickstart).

## Complexity Tracking

No constitution violations, so nothing to justify.

## Review amendment (2026-12-02)

After code review (Małpa), all of the following were implemented on this branch before the PR:

1. **No IPs stored (GDPR)**: dropped `ip` from plays, the IP flags and the "Общий IP" alert. The nginx forwarding question no longer applies. Same-minute timing flags remain.
2. **API split**: shared data at `GET /campaigns/current`, `GET /campaigns/:slug` and `GET /campaigns/:slug/leaderboard`; personal state at `GET /campaigns/:slug/me`; plus `POST …/play` and `PUT …/claim`. There is no per-play history in the API or UI. See [contracts/campaigns-api.md](./contracts/campaigns-api.md).
3. **Generalised to campaigns**:
   - Tables, models and modules are renamed (`campaigns`, `campaign_outcomes`, `campaign_plays`, …; `routes/campaigns.js`, `helpers/campaign-*.js`, `workers/src/jobs/campaign-tick.ts`).
   - `mechanic` and `kind` columns are the extension points.
   - The name "campaign" avoids clashing with the existing SSE `/api/v1/events`.
   - The unreleased migration was rewritten as `add_campaigns`.
4. **Console players**: the rules line «Если у вас нет ПК и только консоль, а вы что-то выиграли — напишите администрации, решим индивидуально».
5. **Env vars renamed**: `CAMPAIGN_ALERT_EMAIL` and `CAMPAIGN_DEV_UNLIMITED_PLAYS`. SSE and notification types renamed: `campaign_jackpot`, `campaign_claim_*`.
