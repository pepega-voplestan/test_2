# Data Model: Events («События») with a points mechanic

**Feature**: `014-events-platform` | **Database**: PostgreSQL via Prisma | **Spec**: [spec.md](./spec.md) | **Mechanic interface**: [contracts/mechanic-interface.md](./contracts/mechanic-interface.md)

## Migration `add_events_platform`

One migration, `20261213163236_add_events_platform`. It has never been applied outside local databases, so it is edited in place. Applied by `prisma migrate deploy` in `api/scripts/start.sh`.

**Shell tables**: `events`, `event_participants`, `event_awards`.
**Points mechanic tables**: `event_points_scores`, `event_points_spins`.
**Enums**: `event_mechanic` (`points`), `event_award_status`.
**Existing tables**: `notifications` gains `payload jsonb` (nullable; existing types leave it null). `User` gains back-relations only.
**Starting data**: the system account «Администрация» and the winter event as a draft (FR-057).

**Rules for every table**
- Every FK to `users` is `onDelete: Restrict`, so no event row is lost with a user row (FR-056).
- No table has a delete path in application code.
- Shell tables hold no mechanic data. A mechanic's tables are named `event_<mechanic>_*`, and only that mechanic's module reads or writes them.

## Validation

Every `jsonb` column is written only through a Zod schema:
- `events.game_config`: the mechanic's `configSchema` (rewards included).
- `events.eligibility`, `event_awards.choice`, `notifications.payload` (one shape per type): shell schemas in `api/src/helpers/validation.js`.
- `event_awards.reward`: the mechanic's reward entry, which extends the shell's `rewardBaseSchema` (`title`, `cap_minor`).

## Constants (not columns)

- `EVENT_TIMEZONE = "Europe/Moscow"` (`api/src/events/time.js`): calendar days, and the time zone of every admin date.
- `EVENT_CURRENCY = "EUR"` (`api/src/events/rewards.js`): the currency of every reward cap.
- `FRONTENDS = { "winter-wheel": "points" }` (`api/src/events/frontends.js`): valid `events.frontend` values and their mechanic.

## Shell entities

### Event → `events`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| slug | text unique | `[a-z0-9-]{3,48}`, not a reserved site path, not starting with `admin` or `workers`. The only address |
| title / description | text | Russian |
| mechanic | `event_mechanic` | Set at creation, never changed |
| frontend | text? | null → the mechanic's default page; otherwise a key of `FRONTENDS` whose mechanic is this event's |
| starts_at / ends_at / claim_ends_at | timestamptz? | null `starts_at` → draft. Order `starts_at < ends_at < claim_ends_at`. `claim_ends_at` is «Выбрать игру до» |
| game_config | jsonb | The mechanic's rules, rewards included. Frozen at the start except the keys the mechanic lists as editable (points: `top_list_size`) |
| eligibility | jsonb | `{ registered_before?, min_shouts? }`. Absent key: off. Key with `null`: on, value still to be set |
| gifting_profile_url | text? | The official Steam profile gifts come from (FR-058) |
| awards_fixed_at | timestamptz? | Job marker, set once (FR-039) |
| created_at / updated_at | timestamptz | |

**Readiness** (every save that leaves `starts_at` set; there is no publish step): all three dates; `game_config` valid with at least one reward; `gifting_profile_url`; no eligibility key `null`. A save with `starts_at` null may be incomplete.

**After the start** the save refuses: a `game_config` change outside the editable keys; a mechanic or slug change; changing a passed date; moving a date before now, except an `ends_at` up to 5 minutes in the past, clamped to the DB clock (stop now).

**Phase** (derived by `getPhase`; half-open ranges):

| Phase | Until | Visible | Who may do what |
|---|---|---|---|
| draft | `starts_at` (forever when null) | no | — |
| active | `ends_at` | yes | join, change own Steam link, play |
| claiming | `claim_ends_at` | yes | choose or change a game; re-pick a rejected one |
| delivering | the last open award becomes final | yes, read-only | — (the admin gifts or annuls) |
| hidden | — | no | — |

After `claim_ends_at`, `getPhase` returns `delivering` while `awards_fixed_at` is null or `event.open_awards > 0` (awards in `pending_choice`, `chosen` or `rejected`, counted by `event-service` when it loads the event, inside the same 30-second cache; `award-service` clears the cache on every status change), else `hidden`. Writes never depend on the count: join and play need `active`, choosing needs `claiming`, both from the dates on the DB clock.

Admin award actions do not depend on the phase, except «Отклонить» (claiming only; see transitions). Every visibility check goes through `getPhase`; nothing stores the phase.

### Participant → `event_participants`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id | FK (Restrict) | unique `(event_id, user_id)` |
| steam_id | text | steamID64 from the `profiles/` link; unique `(event_id, steam_id)`. The link is `https://steamcommunity.com/profiles/<steam_id>` |
| joined_at | timestamptz | From the DB clock |

Changes to `steam_id`: by the user while `active`; afterwards by the admin. A unique violation (P2002) answers 409 «Этот профиль Steam уже участвует».

### Award → `event_awards`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id | FK (Restrict) | `(event_id, user_id)` also references `event_participants (event_id, user_id)`; the gift target is that participant's `steam_id` |
| reward | jsonb | Copy of the reward entry at fixing: `{ title, cap_minor, min_points?, top_rank? }` |
| status | `event_award_status` | `pending_choice · chosen · rejected · delivered · forfeited` |
| choice | jsonb? | `{ app_id, app_url }`, parsed from the store link; nothing is fetched |
| reason | text? | Rejection or annulment reason, shown to the user |
| delivered_at | timestamptz? | |
| created_at / updated_at | timestamptz | |

**Indexes**: `(event_id, status)`; unique `(event_id, user_id)`: one award per participant, enforced by the database.

**Transitions** (listed only in `api/src/events/award-transitions.js`):

```text
fix ──▶ pending_choice
pending_choice ──(user, claiming)──▶ chosen
chosen ──(user change, claiming)──▶ chosen
chosen ──(admin «Подарено», any time after fixing)──▶ delivered                       [final]
chosen ──(admin «Отклонить», reason; claiming)──▶ rejected
rejected ──(user re-pick, claiming)──▶ chosen
pending_choice | chosen | rejected ──(admin «Аннулировать», reason; any time after fixing; notifies)──▶ forfeited   [final]
```

No job changes an award after creating it. What is left after `claim_ends_at` stays until the admin gifts or annuls it; the page is read-only (`delivering`) until then.

### Notification → `notifications` (existing; one added column)

- `payload jsonb?`. Event types write `{ event_award_id }`; `event_award_rejected` and `event_award_forfeited` also write `reason` as sent (a re-pick clears the award's own reason). No FK: the DTO builder batch-loads awards; a missing award drops the `event` part; a hidden event gives `path: null`.
- Types `event_award_pending`, `event_award_rejected`, `event_award_delivered`, `event_award_forfeited` (admin annulment only). `actor_id` is the system account; `shout_id`, `comment_id` null. The 14-day cleanup is unchanged.

## Points mechanic entities

### Rules → `events.game_config` (mechanic = `points`)

```jsonc
{
  "allowance": { "per_period": 1, "period": "calendar_day" },   // per_period 1..100
  "source": {
    "type": "weighted_draw",
    "outcomes": [                                               // 2..24
      { "label": "+10", "points": 10, "weight": 291, "jackpot": false }
    ]
  },
  "rewards": [                                                  // ≥ 1; each exactly one of min_points | top_rank
    { "min_points": 300, "title": "Игра до 5 €", "cap_minor": 500 },
    { "top_rank": 1, "title": "Абсолютный победитель: игра до 100 €", "cap_minor": 10000 }
  ],
  "top_list_size": 10                                           // 0..50; the one key editable after the start
}
```

`min_points` unique; `top_rank` unique and 1..n without gaps.

### Score → `event_points_scores`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | A single-column key because the AdminJS Prisma adapter cannot address a composite one |
| event_id / user_id | unique; FK → `event_participants (event_id, user_id)` | Created in the join transaction (`onJoin`) |
| points | int ≥ 0, default 0 | Sum of the participant's spins; written only in the play transaction |
| reached_points_at | timestamptz? | Time of the spin that brought `points` to its value; tie-break |

**Ranking order** (top list, place and awards alike): owner not banned and not the system account; `points DESC`, `reached_points_at ASC NULLS LAST`, `joined_at ASC`. Index `(event_id, points DESC, reached_points_at)`.

### Spin → `event_points_spins` (append-only)

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| event_id / user_id | FK (Restrict); `(event_id, user_id)` → `event_participants` | |
| idempotency_key | text | Client UUID; unique `(event_id, user_id, idempotency_key)` |
| period_key | text | `YYYY-MM-DD` in `EVENT_TIMEZONE`, from the DB clock; index `(event_id, user_id, period_key)` |
| outcome_index | int | Index into the frozen `source.outcomes`; label and jackpot are read from there |
| points | int ≥ 0 | |
| created_at | timestamptz | `clock_timestamp()` read after the locks |

## Derived values (never stored)

- **Next milestone**: the lowest `min_points` above the participant's points, and the distance to it.
- **Place**: 1-based rank in the ranking order.
- **Eligible**: not banned; `created_at < registered_before` when set; non-deleted shouts ≥ `min_shouts` when set.
- **Next play at**: Moscow midnight after the current `period_key`, once the day's count reaches `per_period`.
