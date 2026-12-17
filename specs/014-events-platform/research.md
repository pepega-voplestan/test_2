# Research: Events platform («События») with a points system

> **History.** This is the original technical input. The end state is described by [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md) and [contracts/](./contracts/) (consolidated 2026-12-16); where this file differs, they win. Still-valid mechanisms are listed in plan.md.

**Feature**: `014-events-platform` | **Spec**: [spec.md](./spec.md) | **Binding technical input**: [technical-constraints.md](./technical-constraints.md)

`technical-constraints.md` is binding. This file records only the choices it left open, and the places where the existing code forces a different name or mechanism while keeping the same meaning. Each entry gives the decision, the rationale, and the alternatives considered.

## R1. API prefix next to the SSE stream

- **Decision**: Keep `/api/v1/events/:slug/...` for the platform routes.
  - `GET /api/v1/events` (exact path, no slug) stays the SSE stream.
  - The platform router never registers a handler on the bare `/events` path.
  - The slugs `by-path` and the empty string are reserved.
  - A regression test asserts that the SSE route still answers `401` to guests after the router is mounted.
- **Rationale**: `routes/index.js` registers the stream with `app.get("/api/v1/events")`, and nginx matches it with `location = /api/v1/events`. Both are exact matches, so `/api/v1/events/<slug>` never reaches the stream in either layer. The constraints and the spec already use this naming.
- **Alternatives**: a `/api/v1/giveaways` or `/api/v1/activities` prefix. That avoids the visual overlap, but every document and table says "events", and mixed names cost more than one reserved slug.

## R2. Serialising a participant's writes

- **Decision**: Take a transaction-scoped advisory lock instead of `SELECT … FOR UPDATE` on the participant row:
  - `pg_advisory_xact_lock(hashtextextended('evp:' || event_id || ':' || user_id, 0))` per participant
  - a second lock `'evs:' || event_id || ':' || social_key`, taken when joining or when the admin changes a Steam target
  - an event-wide key `'evfix:' || event_id`: every `act` and every join takes it **shared** (`pg_advisory_xact_lock_shared`) before the participant lock; award fixing and recalculation take it **exclusive**. Fixing therefore waits for every action still in flight at `ends_at`, and an action that starts after fixing began sees a clock past `ends_at` and is refused

  All are taken through `$queryRaw` inside the transaction. Lock order is always `evfix` → `evp` → `evs` (a key that is not needed is skipped), so they cannot deadlock.
- **Rationale**: The constraint's meaning is "one writer per participant at a time". `FOR UPDATE` cannot lock a row that does not exist yet, and with `join_mode = on_first_action` the first action creates it, so two parallel first actions would both insert. An advisory lock covers both cases and is released at commit. Constitution §IV allows raw SQL for this; Prisma has no locking API. The raw SQL is confined to `api/src/events/locks.js`.
- **Alternatives**:
  - `FOR UPDATE` plus an upsert. This races on the first insert and relies on the unique index to throw.
  - Serializable isolation. It needs retry loops everywhere.

## R3. Database clock and period key

- **Decision**: Right after the locks are taken, the transaction runs `SELECT clock_timestamp() AS db_now, (clock_timestamp() AT TIME ZONE $tz)::date AS period_key, …`. `getPhase(event, db_now)` decides the phase again, and the action stores both `period_key` and `created_at = db_now` from the same row, written explicitly.
- **Why `clock_timestamp()`, not `now()`**: `now()` is the time the transaction *started*. A request that starts at `ends_at − 10 ms`, waits on a lock and then reads `now()` would still see a time before the end and be accepted, which breaks the hard stop (FR-013, US5-6). `clock_timestamp()` is the real time at that statement, read after the wait.
- **Rationale**: One clock decides both the hard stop and the calendar day, so they can never disagree at midnight or at `ends_at`. Postgres knows every IANA zone, including DST zones, so no hand-written offset maths is needed. The constraints' fixed `+3` shortcut is not reused.
- **Alternatives**: computing the day in Node with `Intl`. It works, but it uses the API's clock, a second clock next to the one deciding the phase.
- **"Next action at"**: computed in the same query as `(((clock_timestamp() AT TIME ZONE $tz)::date + 1)::timestamp AT TIME ZONE $tz)` and returned as an ISO instant.

## R4. Idempotency on the wire

- **Decision**: The client generates a UUID v4 per press (`crypto.randomUUID()`) and sends it as `idempotency_key`. On a hit, the server returns the stored action's result with `replayed: true` and status `200`. Keys are unique per `(event_id, user_id)`; a key reused with a different input still returns the stored result.
- **Rationale**: This is the standard pattern (as in Stripe). A retry after a dropped response shows the same outcome instead of "already played today".
- **Alternatives**: no key, relying only on the allowance count. A retry would then surface as a refusal and the user would never see their result.

## R5. EUR price lookup

- **Decision**: Extract `fetchAppDetails(appId, { cc, lang })` into `api/src/helpers/steam.js`.
  - The existing proxy route keeps using it, with no change in behaviour.
  - Price checks call it with `cc=<prize.meta.store_country>` (default `nl`) and `filters=price_overview,basic`, and read `price_overview.final` (minor units, discounts included) and `currency`.
  - A result is a lookup failure, and the choice is saved as `price_unchecked`, when: `currency ≠ prize currency`, `success: false`, the request times out (5 s), or there is no `price_overview` (free or unreleased games).
  - Game names come from `data.name`.
- **Rationale**: Without `cc`, Steam prices by the server IP's region, which is not EUR. The store country is a setting of each `steam_gift` prize. Its default is `nl`, the main gifter's store (Netherlands, EUR), so the checked price is the one the gifter will actually pay. A future gifter in another region only changes the setting. If Steam's reply comes back in a currency other than the prize's, the result counts as a lookup failure (see below), so a misconfigured country or currency pair is caught and never compared across currencies. The existing 1-hour proxy cache is not used for price checks, because a sale price can change within the hour; the cache stays for the public proxy.
- **Alternatives**: scraping the store page, which is fragile, or a third-party price API, which adds a dependency for one number.

## R6. Store URL parsing

- **Decision**: Accept only `https://store.steampowered.com/app/<digits>` with an optional slug and trailing path or query. The host must match exactly. Everything after the ID is discarded, and the canonical URL `https://store.steampowered.com/app/<id>/` is stored. The server never fetches what the user typed (FR-036); it fetches only `appdetails?appids=<id>`.
- **Rationale**: Exact host plus a numeric ID is enough to rule out server-side request forgery and look-alike hosts.
- **Alternatives**: also accepting `steamcommunity.com/app/<id>` links. Not needed now.

## R7. Steam profile key

- **Decision**: Use the same normalisation as `helpers/socials.js` (`normalizeSocialUrl("steam", …)`). `social_key` is `profiles/<steamID64>` or `id/<customUrl>`, lower-cased, and there is no network resolution in this feature.
- **Rationale**: Resolving vanity URLs to a steamID64 needs a Steam Web API key and a network call when joining. The one-Steam-per-event limit (default 1) still blocks the common case, an identical link. The admin's manual check catches a vanity URL and a numeric URL that point to the same account.
- **Alternatives**: `ResolveVanityURL` via the Steam Web API. Listed as a follow-up.

## R8. Award fixing and eligibility logic in the worker

- **Decision**: The end-of-active step runs in `workers/src/jobs/event-phase.ts` as plain Prisma. Eligibility at fixing time is re-implemented in `workers/src/helpers/event-eligibility.ts`: not banned, active status, registered before the cutoff or old enough, shout count. Both implementations are tested against one shared case table, kept as JSON in `specs/014-events-platform/contracts/eligibility-cases.json` and loaded by both test suites.
- **Rationale**: The constraints say the worker and the API share only the database contract. A shared case file keeps the two implementations honest without sharing code across packages. The mirrored system-user constant already sets this precedent.
- **Alternatives**: the worker calls an internal API endpoint. That adds a network hop and an auth surface, and makes the step depend on the API being up.

## R9. Notifications that point at an award

- **Decision**: Add one nullable column, `notifications.event_award_id` (FK to `event_awards`, `onDelete: SetNull`).
  - The sender is the system account «Администрация»: a fixed UUID user row created by this feature's migration, with an unusable password hash and `is_banned = 0`. It is excluded from search and from the user and mention lists.
  - The notification DTO gains `event: { title, path, prize_title, reason, can_claim }` (snake case, like the rest of the API). The dropdown renders the text from `type` and links to the event's short path, or to `/events/:slug`.
- **Rationale**: The table only has `shout_id` and `comment_id`. Without a pointer, the dropdown cannot name the prize or link to the event, and the reason would have to be copied into a column that does not exist. A nullable added column is the smallest change to an existing table, and it changes nothing for existing rows or readers.
- **Alternatives**:
  - A `payload` `jsonb` on notifications. More general, but it opens the table to unvalidated shapes.
  - No pointer, with generic text. That fails FR-050's "with the reason".
- **Delivery timing**: notifications created by the API are pushed with `broadcastToUser`. Those created by the worker (award won) appear on the next fetch, because workers have no SSE access; the dropdown already fetches when it opens.

## R10. Email copies with retries

- **Decision**: Use a transactional outbox: a new `event_email_outbox` table (and the BullMQ worker job `event-email`).
  - The API and the worker insert a row in the same transaction as the change.
  - The worker job runs every minute, sends pending rows through Resend, and retries with exponential backoff up to 5 attempts.
  - It then marks the row `failed`, keeping `last_error`.
  - Rows are never deleted.
  - Workers gain the `resend` dependency and the `RESEND_API_KEY`/`EMAIL_FROM` env in the compose files.
- **Rationale**: "Retried in the background a few times" and "never blocks the action" (FR-052, FR-053) need a durable queue. The API has no BullMQ dependency. An outbox written in the same transaction cannot lose an email when the API restarts and cannot send one for a change that rolled back.
- **Alternatives**:
  - Adding BullMQ to the API. That is a second producer, and the enqueue is not transactional.
  - Sending inline with an in-process retry. The email is lost on restart.

## R11. Admin form per mechanic

- **Decision**: Each mechanic exports `adminForm`, a plain descriptor of sections and fields (`number`, `text`, `checkbox`, `select`, `rows` for outcome lists). One AdminJS custom component, `api/src/admin-event-editor.jsx`, renders the rules, eligibility, limits, settings and prizes sections from the descriptor. It saves through a custom record action, `configure`. The handler validates with the mechanic's `configSchema`, the eligibility, limits and settings schemas, and the prize-kind schemas, and returns Russian field errors. Raw `jsonb` fields are hidden from AdminJS's default edit view.
- **Rationale**: This is what the spec requires: a form, never raw JSON. One renderer means a new mechanic brings a descriptor, not a new React component. AdminJS custom components already work in this repo (`admin-dashboard.jsx`).
- **Alternatives**: a hand-built form per mechanic, which is more code for each mechanic, or a JSON-Schema form library, a new dependency that would bring its own styling into AdminJS.

## R12. Frontend routing for short paths

- **Decision**:
  - `useRoute` gains `{ page: "event"; slug }` for `/events/:slug`, and `{ page: "eventPath"; path }` for any single-segment path that is not an existing route.
  - The event page calls `GET /api/v1/events/by-path/:path`. On `404` it renders a «Не найдено» page with a link to the feed; `/events/:slug` does the same on `404`. This changes one thing for the rest of the site: an unknown single-segment path (e.g. `/foo`) now shows «Не найдено» instead of silently showing the feed. Unknown multi-segment paths keep the feed fallback.
  - A registry, `web/events/frontends.ts`, maps a short path to a lazy component (`wheel → WheelFrontend`). Any other event renders the generic `EventPage`.
  - Reserved short paths are refused on save: `api`, `media`, `events`, `profile`, `shout`, `assets`, plus anything containing `/` or `.`. Anything that **starts with** `admin` or `workers` is refused as well, because nginx matches `location /admin` and `location /workers` as prefixes (`/admin-cup` would reach AdminJS).
- **Rationale**: This follows the spec's decision that the short path chooses the front end, and the spec's «Не найдено» for hidden events (US3-6). A hidden event and a non-existent path must look the same, or the 404 would leak that an event exists. The wheel is lazy-loaded so the feed bundle does not grow.
- **Alternatives**: having the server inject a list of short paths into `index.html`. It saves one request, but nginx serves the HTML statically.

## R13. Rate limiting

- **Decision**: An `eventLimiter` in `app.js`, identical to `postLimiter` (100 per 10 minutes, `perUserKey`), mounted on `POST /api/v1/events/:slug/*` and `PUT /api/v1/events/:slug/*`. It is tested in both auth states, as the constitution requires for per-user limiters with an IP fallback.
- **Rationale**: FR-054 asks for "at least as strict as shout creation". The allowance (1 per day) is the real limit; this one only stops floods.

## R14. Seeding the first event

- **Decision**: The migration inserts the winter event:
  - `status = 'draft'`, `starts_at` and `ends_at` NULL, `short_path = 'wheel'`
  - the default outcomes in `config`
  - eligibility `{ registered_before: null, min_shouts: 1, shouts_before: null, required_socials: ["steam"] }`. The two `null`s mean "on, value still to be set", so publishing is refused until the admin fills them in (FR-012)
  - settings with `gifting_profile_url: null`, which also blocks publishing until set
  - three milestone prizes and one top-place prize

  `starts_at` and `ends_at` are nullable in the database. Publishing requires both, together with the date-order check and a fulfilment end, because the event has prizes.
- **Rationale**: The spec seeds the event without dates (clarification Q4 and the checklist's derived decision 2).
- **Alternatives**: a seed script outside migrations, which would not run in production automatically.

## R15. Caching

- **Decision**: In-process `Map` caches, both cleared by every admin save:
  - event by slug and by short path, 30 s TTL
  - the top list per event, 15 s TTL

  The phase never comes from the cache. The gate recomputes it from the cached dates and the current clock, and writes check it again against the database clock (R3).
- **Rationale**: The constraints say Redis holds nothing that decides a prize. Tens of users need no more.

## R16. Mechanic versions

- **Decision**: The registry is keyed by name, and each mechanic module exports `versions: { 1: {...} }`. `getMechanic(name, version)` throws for an unknown name or version. The points mechanic has only version 1.
- **Rationale**: FR-005 says a behaviour change bumps the version and old events keep their rules. Looking the module up by `(name, version)` from day one costs nothing and makes an unknown version fail loudly instead of silently running under the newest rules.
- **Alternatives**: ignoring the version until a second one exists. Every call site would then need changing later.
