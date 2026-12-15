# Data Model: Events platform («События») with a points system

**Feature**: `014-events-platform` | **Database**: PostgreSQL via Prisma | **Spec**: [spec.md](./spec.md) | **Review changes**: [review-changes.md](./review-changes.md) (supersedes [technical-constraints.md](./technical-constraints.md) and [research.md](./research.md) where they differ)

## Migration `add_events_platform`

There is one migration, `20261213163236_add_events_platform`. It has never been applied outside local databases, so the review changes edit it in place. It is applied by `prisma migrate deploy` in `api/scripts/start.sh`.

**New tables**
- `events`
- `event_prizes`
- `event_participants`
- `event_actions`
- `event_awards`

**Changes to existing tables**
- `notifications` gains one nullable column, `payload jsonb`. Existing types leave it null.
- No other existing column changes.
- `User` gains back-relations only.

**Starting data**
- The system account «Администрация».
- The winter event as a draft (no dates), see FR-057.

**Rules for every table**
- Every FK to `users` is `onDelete: Restrict`, so no event row is ever lost with a user row (FR-056).
- No table has a delete path in application code.

## Validation

Every `jsonb` column is written only through its Zod schema:
- **Mechanic schemas**: `game_config`, `state`.
- **Prize-kind schemas**: `meta`, `kind_data`, `choice`, `target`.
- **Platform schemas**: `eligibility`, `award_rule`, notification `payload` (one shape per notification type).

The schemas live in `api/src/helpers/validation.js`. The mechanic and prize-kind schemas are re-exported from their modules.

## Constants (not columns)

- `EVENT_TIMEZONE = "Europe/Moscow"`, declared once per package (`api/src/events/time.js` and its workers twin). It defines the calendar day for the allowance and the timezone dates are shown in.
- `FRONTENDS = ["winter-wheel"]` in `api/src/events/frontends.js`: the valid values of `events.frontend`.

## Entities

### Event → `events`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| slug | text unique | `[a-z0-9-]{3,48}`, not a reserved site path (see below). The only address: `/events/<slug>` and `/<slug>` |
| title / description | text | Russian |
| mechanic | text | `points` |
| frontend | text? | null → the generic event page; otherwise one of `FRONTENDS`, which must exist on the web side |
| starts_at | timestamptz? | null → draft with no schedule |
| ends_at | timestamptz? | hard stop of the active phase |
| claim_ends_at | timestamptz? | «Получить приз до»: the only deadline after the end |
| game_config | jsonb | mechanic rules (below). Frozen once `now ≥ starts_at` |
| eligibility | jsonb | `{ registered_before?, min_shouts? }`. An absent key means the condition is off. A key present with `null` means "on, value still to be set" |
| gifting_profile_url | text? | The official Steam profile the gifts come from, shown on the page (FR-058) |
| top_list_size | int 0..50, default 10 | 0 hides the top list. Editable after the start |
| awards_fixed_at / unclaimed_forfeited_at | timestamptz? | Job markers. Each is set once and guards its job step against a second run |
| created_at / updated_at | timestamptz | |

There is no `status`, `published_at`, `visible_from`, `registration_starts_at`, `fulfil_ends_at`, `hidden_at`, `timezone`, `short_path`, `mechanic_version`, `limits` or `settings`.

**Reserved slugs**: the existing top-level site routes, plus anything starting with `admin` or `workers` (a prefix match would reach those apps).

**Date validation** (every save, through any path): the dates present must be in the order `starts_at < ends_at < claim_ends_at`.

**Readiness validation** (every save that leaves `starts_at` set): there is no publish step, so an event goes live by itself at `starts_at`. A save that sets or keeps `starts_at` must therefore also pass:
- `ends_at` and `claim_ends_at` present
- `game_config` valid against the mechanic schema, with at least one outcome
- at least one non-retired prize
- `gifting_profile_url` present when the event has a `steam_gift` prize
- no eligibility key left `null`

A save with `starts_at` null may be incomplete.

**After the start** (`now ≥ starts_at`), the save refuses:
- any change to `game_config` or `mechanic`
- changing a date that has already passed
- moving a date to before now. Exception: a new `ends_at` up to 5 minutes in the past is clamped to `clock_timestamp()`, so setting `ends_at` to "now" in the form stops the event
- changing the slug
- any prize change except a higher `price_cap_minor`, a higher `quantity` (`remaining` grows by the same amount) or a new `title`

Title, description, `frontend`, eligibility, `gifting_profile_url` and `top_list_size` stay editable.

**Phase** (derived, `getPhase`; ranges are half-open, `[start, end)`):

| Phase | From | Until | Visible |
|---|---|---|---|
| draft | — | `starts_at` (forever when null) | no |
| active | `starts_at` | `ends_at` | yes |
| claiming | `ends_at` | `claim_ends_at` | yes |
| hidden | `claim_ends_at` | — | no |

A phase that is not visible is answered with 404 «Событие не найдено». Every visibility check (public routes, notifications, workers) goes through `getPhase`; nothing stores it.

**Points config (`mechanic = points`)**:

```jsonc
{
  "allowance": { "per_period": 1, "period": "calendar_day" },   // per_period: int 1..100
  "source": {
    "type": "weighted_draw",
    "outcomes": [                                               // 2..24 items
      { "label": "+10", "points": 10, "weight": 291, "jackpot": false }  // points int ≥ 0, weight int ≥ 1, label 1..32 chars
    ]
  }
}
```

The mechanic registry is flat (`getMechanic(name)`). A later change to a mechanic adds optional fields with defaults; a change that makes the same config behave differently is a new mechanic name.

### Prize → `event_prizes`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id | FK → events | |
| kind | text | `steam_gift` |
| title | text | Russian, e.g. «Игра из списка желаемого до 5 €» |
| quantity / remaining | int? | NULL means unlimited. `remaining` starts equal to `quantity`; it is `quantity` minus the awards not forfeited, so every forfeit returns its unit |
| price_cap_minor | int > 0 | cents |
| currency | text | `EUR` |
| award_rule | jsonb | `{ type: "milestone", threshold: int ≥ 1 }` or `{ type: "top", rank: int ≥ 1 }` |
| retired_at | timestamptz? | Set when the admin removes the prize before the start. A retired prize is never shown, awarded or counted. Rows are never deleted |
| meta | jsonb | Prize-kind settings. For `steam_gift`: `{ store_country }`, a lower-case ISO 3166-1 alpha-2 code, default `nl`: the gifter's own store, whose price counts |
| created_at | timestamptz | |

**Validation**: thresholds are unique among an event's non-retired milestone prizes, and ranks are unique among its non-retired top-place prizes.

**Saving**: «Настроить» upserts prizes by `id`. A prize missing from the form gets `retired_at` (before the start only); it is never deleted.

**Index**: `(event_id)`.

### Participant → `event_participants`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id | FK (Restrict) | unique `(event_id, user_id)` |
| steam_id | text | The steamID64 from the submitted `profiles/<steamID64>` link. Unique `(event_id, steam_id)`: one participant per Steam account |
| kind_data | jsonb | `{ steam: { url } }`, the normalised profile link |
| points | int ≥ 0 | Cache of `SUM(event_actions.points_delta)`, written only in the action transaction |
| reached_points_at | timestamptz? | Time of the action that brought `points` to its current value. Ranking tie-break |
| state | jsonb | `{}` for points |
| last_action_at / joined_at | timestamptz | |

There is no participant `status`: every participant is active. Withdrawing and disqualifying do not exist.

**Ranking order**: owner not banned, `points DESC`, then `reached_points_at ASC`. Index `(event_id, points DESC, reached_points_at)`.

**Steam link changes**: by the user while the phase is `active`; after `ends_at` only by the admin («Сменить профиль Steam»), which also updates `target` on the participant's non-final awards. A unique violation on `(event_id, steam_id)` (P2002) answers 409 «Этот профиль Steam уже участвует».

### Action → `event_actions` (append-only)

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id | FK | |
| kind | text | `play` |
| idempotency_key | text | UUID from the client. Unique `(event_id, user_id, idempotency_key)` |
| period_key | text | `YYYY-MM-DD` in `EVENT_TIMEZONE`, from the database clock. Index `(event_id, user_id, period_key)` |
| points_delta | int ≥ 0 | |
| input | jsonb | `{}` for play |
| result | jsonb | `{ outcome_index, label, points, jackpot }` |
| created_at | timestamptz | Written explicitly from `clock_timestamp()` read after the participant lock, never from the column default |

There is no update or delete path.

### Award → `event_awards`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id / prize_id | FK | |
| action_id | FK → event_actions? | NULL for milestone and top-place awards |
| status | text | `pending_choice` · `chosen` · `rejected` · `delivered` · `forfeited` |
| choice | jsonb? | `{ app_id, app_url, app_name?, price_minor?, price_currency?, price_checked_at?, price_unchecked? }` |
| target | jsonb | Copied from `participant.kind_data` at fixing. Changed by the admin only |
| reason | text? | Rejection reason, or the forfeit text shown to the user |
| forfeit_reason | text? | `claim_expired` · `admin`. Set with `status = forfeited` only |
| delivered_at | timestamptz? | |
| created_at / updated_at | timestamptz | |

**Indexes**: `(event_id, status)`, `(event_id, user_id)`, `(prize_id)`.

**State transitions** (one helper owns them all, `api/src/events/award-transitions.js`, mirrored in the worker for `claim_expired` only):

```text
fix ──▶ pending_choice
pending_choice ──(user choice, claiming)──▶ chosen
chosen ──(user change, claiming)──▶ chosen
chosen ──(admin «Подарено», before claim_ends_at)──▶ delivered   [final]
chosen ──(admin «Отклонить», reason)──▶ rejected                 not a forfeit; never moves the prize
rejected ──(user re-pick, claiming)──▶ chosen
pending_choice | chosen | rejected ──▶ forfeited   [final], stock returned, with forfeit_reason:
    claim_expired   the event-phase job at claim_ends_at (no notification)
    admin           «Аннулировать», reason required (notifies the owner)
```

The spec's "awaiting choice" is `pending_choice`. An award never moves to another participant.

### Notification → `notifications` (existing; one added column)

- Adds `payload`: jsonb, nullable. Event notifications write `{ event_award_id }`; `event_award_rejected` and `event_award_forfeited` also write `reason`, the reason as sent, because the award's own reason is cleared when the user re-picks. There is no FK; the DTO builder batch-loads the awards by these ids, and a missing award means the notification renders without its `event` part.
- New types `event_award_pending`, `event_award_rejected`, `event_award_delivered`, `event_award_forfeited` (only for «Аннулировать»):
  - `actor_id` is the system account
  - `shout_id` and `comment_id` are NULL
- The 14-day TTL cleanup is unchanged.

## Derived values (never stored)

- **Current milestone**: the prize with the highest `award_rule.threshold ≤ points`.
- **Next milestone**: the lowest threshold above `points`, and the distance to it.
- **Place**: the 1-based rank in the ranking order, among participants who count.
- **Eligible**:
  - owner not banned
  - `user.created_at < registered_before`, when set: a plain timestamp comparison
  - the count of the user's non-deleted shouts ≥ `min_shouts`, when set
- **Next action at**: local midnight (`EVENT_TIMEZONE`) after the current `period_key`, as an instant, when the period's count has reached `per_period`.
