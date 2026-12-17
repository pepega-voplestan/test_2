# Technical Constraints: Events platform («События») with a points system

> **History.** This is the original technical input. The end state is described by [spec.md](./spec.md), [plan.md](./plan.md), [data-model.md](./data-model.md) and [contracts/](./contracts/) (consolidated 2026-12-16); where this file differs, they win. Still-valid mechanisms are listed in plan.md.

**Spec**: [spec.md](./spec.md) | **Input**: [input.md](./input.md)

`spec.md` is the product part. This file is the "how", and `/speckit-plan` MUST read it alongside the spec and carry it into `plan.md`, `data-model.md`, `contracts/` and `research.md` rather than working it out again. It comes from `events.md` at the repo root, cut down to the must-have scope: no Santa, no gift or key tables, no key encryption, no themes, no shop or raffle modes, no leaderboard caching. Where `events.md` disagrees with this file, this file wins. Names are proposals; the plan may rename them, but not change their meaning.

## Schema (Prisma, one migration)

Mechanic rules, eligibility, limits, per-user state, per-kind details and award choices are **`jsonb`**. Each is validated by a Zod schema on every write, chosen by the mechanic or by the prize kind. Everything the server filters, sorts, locks or joins on is a real column, never a key inside `jsonb`.

**`events`**
- `id` uuid PK, `slug` unique, `short_path` unique nullable, `title`, `description`
- `mechanic` text (`points`), `mechanic_version` int, default 1
- `status`: `draft` · `published` · `cancelled`
- `timezone` text (`Europe/Moscow`)
- Phase dates, all `timestamptz`, all nullable except `starts_at` and `ends_at`: `visible_from`, `registration_starts_at`, `starts_at`, `ends_at`, `claim_ends_at`, `fulfil_ends_at`, `hidden_at`
- `config` **jsonb**: the mechanic's rules
- `eligibility` **jsonb**: `{ registered_before?, min_account_age_days?, min_shouts?, shouts_before?, required_socials?: ["steam"] }`
- `limits` **jsonb**: `{ participants_per_social: { steam: 1 } }`. One award per participant is a fixed rule, not a limit
- `settings` **jsonb**: `{ join_mode: "explicit" | "on_first_action", allow_withdraw: bool, allow_disqualify: bool, top_list_size: 10, gifting_profile_url }`
- Markers for the end-of-phase steps: `awards_fixed_at`, `forfeited_at`
- `created_at`, `updated_at`

Because the seeded first event has no dates, `starts_at` and `ends_at` are required to publish, not to save a draft.

**`event_prizes`**
- `id`, `event_id` FK, `kind` (`steam_gift`), `title`
- `quantity` and `remaining`, both int nullable (null means unlimited)
- `price_cap_minor` int, `currency` (`EUR`), `requires_manual_check` bool
- `award_rule` **jsonb**: `{ type: "milestone", threshold }` or `{ type: "top", rank }`
- `retired_at` timestamptz nullable: a prize removed before the start is retired, never deleted
- `meta` **jsonb**: the kind's own settings. For `steam_gift`: `{ store_country: "nl" }`, the Steam store whose price counts (the gifter's own store)

**`event_participants`**
- `id`, `event_id`, `user_id` (FK `onDelete: Restrict`), unique `(event_id, user_id)`
- `status` text: `active` · `withdrew` · `disqualified`
- `in_winner_pool` bool: set at award fixing for everyone eligible then
- `points` int: a cache of the action-log sum, updated in the same transaction as each action. Index `(event_id, points DESC)`.
- `state` **jsonb**: per-mechanic progress; empty for points today
- `draft_choice` **jsonb**, nullable: the wished game before awards are fixed, validated by the prize kind
- `kind_data` **jsonb**: `{ steam: { url, key } }`, recorded at joining. `key` is the steamID64, or a normalized profile path.
- `social_key` text nullable, index `(event_id, social_key)`
- `last_action_at`, `joined_at`

**`event_actions`** (append-only)
- `id`, `event_id`, `user_id`, `kind` (`play`)
- `idempotency_key`, unique `(event_id, user_id, idempotency_key)`
- `period_key` (e.g. `2026-12-17`), index `(event_id, user_id, period_key)`
- `points_delta` int ≥ 0
- `input` **jsonb**, `result` **jsonb**
- `created_at`, which is also the ranking tie-break time

**`event_awards`**
- `id`, `event_id`, `user_id`, `prize_id` FK, `action_id` nullable FK
- `status`: `pending_choice` · `chosen` · `rejected` · `delivered` · `forfeited`
- `choice` **jsonb**: `{ app_id, app_url, app_name?, price_minor?, price_currency?, price_checked_at?, price_unchecked? }`
- `target` **jsonb**: copied from `participant.kind_data` when awards are fixed
- `reason`, `forfeit_reason` (`fulfilment_ended` · `withdrew` · `check_failed` · `moved` · `cancelled`), `manual_check_result` (`passed` · `failed`), `manual_check_note`, `manual_check_at`, `delivered_at`, `created_at`, `updated_at`
- Index `(event_id, status)`

**`event_audit_log`** (append-only)
- `event_id`
- `actor` (admin login or `system:<job>`)
- `action`, `target_type`, `target_id`
- `details` **jsonb** (values before and after)
- `created_at`

**Example `config` for the points mechanic:**

```jsonc
{
  "allowance": { "per_period": 1, "period": "calendar_day" },
  "source": {
    "type": "weighted_draw",
    "outcomes": [
      { "label": "+10", "points": 10, "weight": 291 },
      // { "label": "Мимо", "points": 0, "weight": 300 } is allowed; the first event leaves it out
      { "label": "Джекпот", "points": 500, "weight": 7, "jackpot": true }
      // … weights are positive integers, so the odds are exact
    ]
  }
}
```

## Mechanics and prize kinds as modules

- Mechanics live in `api/src/events/mechanics/<name>.js`, registered in a plain map (the `searchHandlers` pattern). Shape: `{ configSchema, adminForm, publicView, act → { pointsDelta, result }, fixAwards? }`. Mechanic code never opens transactions, sends SSE or makes HTTP calls.
- Prize kinds live in `api/src/events/prize-kinds/<kind>.js`, registered the same way. Shape: `{ metaSchema, joinDataSchema, choiceSchema, validateChoice }`. `steam_gift` parses a store URL into an app ID and looks the price up by app ID through the Steam proxy logic, extracted into `helpers/steam.js`.
- The admin form per mechanic is generated from the mechanic's description of its fields (`adminForm`), so a new mechanic brings its own form.

## Time gate and hard stop

- `getPhase(event, now)` is the only place that decides the phase.
- `requireEventPhase(...)` wraps every event route. A wrong phase returns `410 Gone` with `{ error, phase }`.
- The phase is checked again inside the write transaction against the database clock, read with `clock_timestamp()` after the locks are taken (`now()` is the transaction start and would let a request that waited on a lock past `ends_at` through).
- Every response carries `server_now`.

## Concurrency and correctness

- One transaction per action:
  1. lock: the event's fix key (shared) and the participant (advisory locks, R2)
  2. read the database clock
  3. look up the idempotency key (a retry gets its stored result even after the end)
  4. check the phase again
  5. count the period's actions against the allowance
  6. call `mechanic.act`
  7. insert the action, with `created_at` from step 2
  8. update `points` and `last_action_at`
- Results use `crypto.randomInt`. Stock is decremented atomically (`updateMany … where remaining > 0`). Per-event limits are checked under locks, not with unique indexes.
- Single writers:
  - the participation service is the only writer of participants and actions
  - the award service is the only writer of awards and `remaining`
  - one helper owns every award transition
- Redis never holds anything that decides a prize. Event config is cached in the API process (30 s TTL, cleared on admin save).

## Background jobs (workers, BullMQ)

- `event-phase` job. When `ends_at` passes, it fixes awards. When `fulfil_ends_at` passes, it forfeits awards. Each step is guarded by its marker, and a periodic sweep catches a missed run.
- Email copies are sent through a BullMQ job with a few retries and a logged final failure. They never block the action that caused them.
- Workers (TS) and the API (JS) share only the database contract.

## HTTP surface (`/api/v1`, session auth, Zod in `helpers/validation.js`)

```
GET  /events/by-path/:path         → resolves a short path to a slug (frontend routing)
GET  /events/:slug                 → publicView + my participant state + eligibility reasons + my place + top list + my awards + server_now
POST /events/:slug/join            (gate: registration | active; join_mode explicit)
POST /events/:slug/withdraw        (allow_withdraw)
POST /events/:slug/act   {idempotency_key, input}                (gate: active)
PUT  /events/:slug/draft-choice {…kind choice}                   (gate: active)
PUT  /events/:slug/awards/:id/choice {…kind choice}              (gate: claiming; or fulfilment when rejected)
```

## Notifications and admin

- New notification types `event_award_pending`, `event_award_rejected`, `event_award_delivered`, sent by the system account «Администрация». `notifications.actor_id` stays NOT NULL.
- AdminJS resources: Event, Prize and Participant (read-only after start), Action (always read-only), Award (with the queue actions), and Audit log (read-only). Any uncaught error in `admin.js` exits the process in production, so every admin action needs a test.

## Frontend (structure only)

- Routing maps the short path to a lazy-loaded front-end component (`/wheel` → wheel). `/events/:slug` uses the generic page.
- Any `410` refetches the event and switches to the new phase.
- No optimistic UI for points or prizes: animate while waiting, then settle on the server result. This is consistent with Constitution §V, which covers only the mutations the design treats as optimistic.

## Verification

Required tests:
- `getPhase` at every boundary, ±1 ms, including skipped phases
- date-order validation on save
- an action after `ends_at` returns `410`
- a 0-point outcome logs an action, uses up the allowance and leaves points unchanged
- negative points and non-positive weights are refused on save
- the same idempotency key sent twice gives one action row
- parallel actions never exceed the allowance
- stock of 1 under parallel awards gives exactly one award
- every disallowed transition is refused
- delivery is refused for a banned or disqualified owner and when a required manual check is missing
- a duplicate Steam key is refused
- top-place recalculation
- withdraw forfeits
- a choice over the cap is refused; a failed lookup saves the choice as unchecked
- the price lookup uses the prize's store country; a reply in another currency counts as a failed lookup
- a failed email never fails the action and is retried
- each job step run twice gives the same result
- every AdminJS action has a test
