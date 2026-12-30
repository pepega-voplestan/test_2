# Testing Reference

## Commands

```sh
make test              # API unit + integration (cd api && npm test)
make test-web          # Web tests (cd web && npm test)
make test-workers      # Workers tests (cd workers && npm test)
make test-all          # All three sequentially
make test-coverage     # API v8 coverage → api/coverage/
make test-web-coverage # Web v8 coverage → web/coverage/
make test-docker       # API in Docker (docker-compose.test.yml)
```

## API Tests (`api/tests/`)

Run sequentially.

- `setup.js` — globalSetup: requires `TEST_DATABASE_URL`; runs `prisma migrate reset --force` against PostgreSQL test DB; writes temp `.env.test`
- `env.js` — setupFiles: loads `.env.test` into `process.env`
- `helpers.js` — `getApp()` (lazy import), `request()` (supertest), `authenticatedAgent(user)` (session cookie), `cleanDb()` (keeps the system account «🛡️ Администрация», which comes from a migration), `disconnectDb()`
- `log-capture.js` — `captureLogs()`: reads log lines off stdout. Logging is off under `NODE_ENV=test` and configured at import, so set another `NODE_ENV` and `vi.resetModules()` first
- `fixtures/index.js` — `createUser()`, `createShout()`, `createComment()`, `createPoll()`, `createPollVote()`, `createIgnoredUser()`, `createSocial()`, and for events `createEvent()` (active now, points rules with `DEFAULT_REWARDS`), `createParticipant()` (unique `steam_id` from `nextSteamId()`, `profiles/` URL via `steamProfileUrl()`; also creates the score row), `setPoints()`, `createAward()`; `createNotification()` takes an optional `payload`. Users have `_rawPassword` for auth in tests.

**Mocked in tests:** `email.js` (no-op), `sse.js` (no-op, prevents heartbeat leak), `admin.js` (no-op, skips AdminJS init)

**Coverage:** v8, `src/**/*.js`, excludes `server.js`/`swagger.js`, reports to `api/coverage/`

**Test suites:**
- `unit/` — auth, admin, common, email, media, mentions, socials, sse, validation, app.setup; events: admin-events, event-award-transitions, event-eligibility, event-gate, event-points-mechanic, points-awards, admin-msk-time, steam-store-url
- `integration/` — health, auth, shouts, comments, likes, announcements, notifications, feed, upload, users, polls, socials, gifs, ignored-users, index, logging (what is logged, and that emails, codes and query arguments never are); events: `events-*.test.js` (play — incl. join validation and the shared-profile 409 —, choice, admin, concurrency — incl. score = sum of spins —, eligibility, notifications — payload with and without a loadable award, `path` null once hidden —, rate-limit, seed, sse-unaffected)
- **Eligibility cases** live in `specs/014-events-platform/contracts/eligibility-cases.json` and drive `unit/event-eligibility.test.js` (eligibility is checked by the API only; the worker no longer re-checks it). Add a case there, not in the test. The conditions are `registered_before` (strict timestamp compare against `users.created_at`; registering exactly at the cutoff is too late) and `min_shouts` (non-deleted shouts of any date), plus not banned.
- **Points award cases** live in `specs/014-events-platform/contracts/points-awards-cases.json` (`cases` for the pure `assignAwards`, `database` for ranking/exclusions) and drive both `unit/points-awards.test.js` and the worker's `points-awards.test.ts`, so the API and worker copies of the calculation cannot drift. Add a case there, not in either test.

## Web Tests (`web/`)

jsdom + @testing-library/react.

- `tests/helpers.tsx` — `renderWithProviders()` wraps all context providers
- Context tests (co-located): AuthContext, ThemeContext, NotificationsContext, ContentPreferencesContext, IgnoredUsersContext
- Hook tests (co-located): useRoute (path routing, event routes), useSSE (reconnect, backoff 1s→30s), useMentionUsers (lazy load, module-level cache)
- Unit: `effectiveLength.test.ts` — char counting, mention normalization (`@[name:id]`→`@name`), spoiler stripping (`||…||`), newline cost (40 chars each)
- Coverage: `components/**`, `context/**`, `hooks/**`

**Note:** `components/` directory has no test files (contexts + hooks are covered).

## Workers Tests (`workers/tests/`)

Vitest, no jsdom. `npm test` needs `TEST_DATABASE_URL` (same test DB as the API): `tests/setup-db.ts` runs `prisma migrate reset` with the API's schema, and files run one at a time (`fileParallelism: false`). Only the event jobs use the DB — advisory locks and the award ranking can't be faked. The media jobs take their dependencies by injection (`db`, `fileSystem`, clock, grace periods), so their tests need neither PostgreSQL nor Redis — the fakes are plain in-memory objects, including a `dirs`-backed filesystem and an `updateMany` that reproduces Prisma's compare-and-set semantics.

- `original-downgrade.test.ts` — the 24h original-quality sweep
- `reclaim.test.ts` — the shared removal mechanism: survivor verification, marker-before-unlink ordering, dry run, concurrent-modification
- `media-refs.test.ts` — what protects media from reclaim, including the personal GIF library and ban-removed content
- `media-reclaim.test.ts` — the daily never-published sweep, its protections, and cursor batching
- `event-phase.test.ts`, `points-awards.test.ts` (feature 014; helpers in `event-db.ts`) — award fixing, reruns as no-ops, nothing happening at `claim_ends_at`, and parity with the API's award calculation
- `db-backup.test.ts` — `DATABASE_URL` → libpq env, pruning (never the newest, ignores `.partial`), and a real `pg_dump` round trip plus failure cleanup; the last two skip when `pg_dump` is not on `PATH`

- `logger.test.ts` — job context on log lines, and one error line per failed job

`notification-cleanup` is untested.

## Git Hooks (Husky)

- **Pre-commit**: `npm run lint` for api and web
- **Pre-push**: `npm test` for api and web

Neither hook covers `workers/` — CI does.

## CI/CD

**CI** (`.github/workflows/ci.yml`): on PRs to main — install deps for api/web/workers, generate the Prisma client for api and workers, then lint and test all three.

**Deploy** (`.github/workflows/docker.yml`): manual `workflow_dispatch` — build + push images to GHCR, deploy via SSH.

## Linting

| Package | Config |
|---------|--------|
| `api/` | `@eslint/js` recommended; Node globals; `console.*` not linted, but see [Logging](logging.md); `_`-prefix unused vars |
| `web/` | `typescript-eslint` recommended; `react-hooks` rules; `no-explicit-any` = warn; `_`-prefix unused vars |
