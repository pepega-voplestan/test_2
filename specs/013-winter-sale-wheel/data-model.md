# Data Model: Winter Sale Wheel

**Feature**: `013-winter-sale-wheel` | **Database**: PostgreSQL via Prisma | **Spec**: [spec.md](./spec.md) | **Research**: [research.md](./research.md)

One migration, `add_campaigns`, applied automatically by `prisma migrate deploy` in `api/scripts/start.sh`:

- **New tables:** creates the tables below.
- **Existing table changed:** relaxes one constraint on an existing table: `notifications.actor_id` becomes nullable (R10).
- **Starting data:** seeds the 2026 event, its outcomes and its tiers (R15).

No other existing column changes. The `User` model gains back-relations only, which changes nothing in the database.

No row in any wheel table is ever hard-deleted (§III, FR-044). The foreign keys to `users` use `onDelete: Restrict`, unlike the `Cascade` used by `socials`, so the event history cannot vanish with a user row.

## Entities

### Campaign → `campaigns`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| slug | text, unique | `winter-2026` |
| mechanic | text | How a play picks an outcome. `wheel` is the only one today |
| play_starts_at | timestamptz | 2026-12-17 00:00 MSK |
| play_ends_at | timestamptz | 2027-01-03 00:00 MSK (exclusive) |
| lock_at | timestamptz | 2027-01-03 00:00 MSK |
| choice_deadline_at | timestamptz | 2027-01-03 12:00 MSK |
| repick_deadline_at | timestamptz | 2027-01-04 18:00 MSK |
| sale_ends_at | timestamptz | 2027-01-04 21:00 MSK |
| account_cutoff_at | timestamptz | 2026-12-01 00:00 MSK. Applies to registration and to the qualifying shout |
| gifting_steam_url | text | Official gifting profile shown on the page (FR-031) |
| grand_prize_cap_cents | int | 10000 |
| plays_per_day | int | 1. Spins per player per Moscow day (FR-003) |
| claims_per_user | int | 1. Gift claims per player per event (FR-018) |
| accounts_per_steam | int | 1. Site accounts that may share one Steam account (FR-027) |
| locked_at | timestamptz? | Set once by the lock step. Its NULL value is the idempotency guard |
| closed_at | timestamptz? | Set once by the close step |
| created_at | timestamptz | |

**Active event**: `GET /wheel` returns the event with the latest `play_starts_at` among events that are upcoming within 14 days, running, or closed less than 14 days ago (read-only after close). The migration seeds exactly one.

**Validation**: `play_starts_at < play_ends_at ≤ lock_at < choice_deadline_at < repick_deadline_at < sale_ends_at`. Settings are editable only while `now < play_starts_at` (FR-035).

### CampaignOutcome → `campaign_outcomes`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK → campaigns | |
| position | int | Order on the wheel. Unique per campaign |
| kind | text | What the outcome grants. `points` is the only one today |
| points | int > 0 | No zero outcome (FR-012) |
| weight | int > 0 | Tenths of a percent. Weights sum to 1000 per event |
| label | text | Russian label, e.g. `+10`, «Джекпот», «Суперджекпот» |
| is_jackpot | bool | Triggers the toast and admin alert |

**Seed**: 10/291, 20/250, 30/180, 50/120, 75/80, 100/50, 200/20, 500/7 (jackpot), 1000/2 (jackpot).

### CampaignTier → `campaign_tiers`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| threshold | int | Points, unique per event |
| cap_cents | int | EUR cents |
| label | text | «Игра из списка желаемого до 5 €» |

**Seed**: 300 → 500 cents; 500 → 1500 cents; 1100 → 3000 cents.

### CampaignParticipant → `campaign_participants`

Created in the same transaction as a user's first spin.

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| user_id | FK → users (Restrict) | |
| steam_url | text | Snapshot of the Steam social link at the first spin. The gift target (FR-025) |
| steam_key | text | steamID64, or a normalized profile path when resolution fails (R5) |
| first_play_at | timestamptz | |

**Unique**: `(campaign_id, user_id)`. **Index**: `(campaign_id, steam_key)`. Steam sharing is limited by the event's `accounts_per_steam`, checked by the API (R14).

### CampaignPlay → `campaign_plays` (append-only)

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| user_id | FK → users (Restrict) | |
| day | date | Moscow calendar date, computed by the server (R1) |
| outcome_id | FK → campaign_outcomes | |
| points | int | Copied from the outcome at spin time |
| created_at | timestamptz | Also the tie-break time (R7) |

**Index**: `(campaign_id, user_id, day)`, for sums and the daily count. Spins per day are limited by the event's `plays_per_day`, checked by the API (R14). No update or delete path exists.

### CampaignClaim → `campaign_claims`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| user_id | FK → users (Restrict) | |
| status | text | `open` · `locked` · `sent_back` · `delivered` · `forfeited` |
| tier_id | FK → campaign_tiers? | Highest tier reached. Fixed at lock |
| is_grand_prize | bool | Set at lock or by a hand-over action. Cap from `grand_prize_cap_cents` |
| steam_app_id | int? | Parsed from the validated store URL |
| steam_app_url | text? | Canonical `https://store.steampowered.com/app/<id>/` |
| steam_url | text? | Gift target, copied from the participant at lock |
| profile_checked_at / profile_checked_note | timestamptz? / text? | Manual check (the admin's confirmation plus a short note). Required before delivery for the 30 € tier and the grand prize (FR-034) |
| price_cents / price_currency / price_checked_at | int? / text? / timestamptz? | Last EUR price lookup (R12) |
| reason | text? | Send-back reason, shown to the user |
| handled_at | timestamptz? | Last admin action |
| created_at / updated_at | timestamptz | |

**Index**: `(campaign_id, user_id)`. Claims per player are limited by the event's `claims_per_user`, checked by the API (R14). A player's current claim is their latest one.

**Lifecycle**: the row is created when the user first sets a game. If no row exists by then, the lock step creates one for every eligible user at or above 300 points.

**State transitions** (one helper owns all of them; anything else is refused, FR-022):

```text
open ──(lock step, ≥300 pts, eligible)──▶ locked
locked ──(admin «Вручено»; game set; check done if 30 €/grand)──▶ delivered   [final]
locked ──(admin «Вернуть», reason)──▶ sent_back
sent_back ──(user picks a game ≤ repick deadline)──▶ locked
open | locked | sent_back ──(close step at sale end)──▶ forfeited          [final]
```

- **Game edits**: the user can create or change an `open` claim only before `locked_at`; change a `locked` claim before `choice_deadline_at`; and change a `sent_back` claim before `repick_deadline_at`. After lock, a user with no claim cannot create one.
- **Tier before lock**: not stored; computed from current points on every read, so crossing a milestone upgrades the claim. The lock step writes `tier_id`.
- **Deliver**: refused when the owner is banned (the claim is void while the ban lasts).
- **Grand-prize hand-over**: the former winner falls back to their own tier gift.
- **Bans**: "voided by ban" is derived from `users.is_banned`, never stored (R8).

### SteamLinkChangeRequest → `steam_link_change_requests`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id, user_id | FK | |
| old_url / new_url | text | `new_url` is NULL if the link was removed |
| status | text | `pending` · `approved` · `rejected` |
| decided_at | timestamptz? | |
| created_at | timestamptz | |

**Approval**: updates `campaign_participants.steam_url` and `steam_key`, and any non-final claim's `steam_url`, in one transaction. It is refused if the new `steam_key` is already used by `accounts_per_steam` other participants.

### CampaignFlag → `campaign_flags`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| kind | text | `timing` (no IP flags: IPs are never stored) |
| key | text | The IP address, or the sorted user-id pair for timing |
| user_ids | text[] | Accounts involved |
| status | text | `open` · `resolved` |
| created_at | timestamptz | |

**Unique**: `(campaign_id, kind, key)`, so each flag is created once and alerted once.

### CampaignAuditLog → `campaign_audit_log` (append-only)

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| actor | text | Admin login email from the AdminJS session, or `system:campaign-tick` |
| action | text | e.g. `claim.deliver`, `claim.send_back`, `outcome.update`, `grand_prize.handover`, `lock`, `close` |
| target_type / target_id | text | |
| details | jsonb | Before and after values, reason |
| created_at | timestamptz | |

### CampaignMailLog → `campaign_mail_log`

| Field | Type | Notes |
|---|---|---|
| id | uuid PK | |
| campaign_id | FK | |
| kind | text | `digest` · `locked` · `deadline` · `three_hours` · `fail_lock` · `fail_close` |
| key | text | e.g. Moscow date for the digest, `once` for the others |
| sent_at | timestamptz | |
| ok | bool | False if the send failed (logged, not retried, FR-041) |

**Unique**: `(campaign_id, kind, key)`, so scheduled admin emails go out at most once (R9).

### Notification → `notifications` (existing; one change)

- `actor_id` becomes **nullable**.
- New `type` values: `campaign_claim_delivered`, `campaign_claim_sent_back`, `campaign_claim_pick_game`, with `actor_id = NULL`, `shout_id = NULL` and `comment_id = NULL`.
- The existing 14-day TTL cleanup applies unchanged.

## Derived values (never stored)

- **Points** = `SUM(campaign_plays.points)` per `(event, user)`.
- **Current tier** = the highest `campaign_tiers.threshold ≤ points`.
- **Rank**: ordered by points descending, then by the latest spin's `created_at` ascending.
- **Eligible**: `NOT users.is_banned`, `users.created_at < account_cutoff_at`, ≥1 non-deleted shout before `account_cutoff_at` (checked on every call, R4), and a Steam link on the first spin.
- **Expected cost so far**: the sum of current-tier caps over eligible participants, with the leader counted at the grand-prize cap.

## Review amendment (2026-12-02)

- **Generic names**: tables are named for campaigns, not the wheel, so later giveaways can reuse them:
  - `campaigns`, `campaign_outcomes`, `campaign_tiers`, `campaign_participants`, `campaign_plays`, `campaign_claims`
  - `campaign_flags`, `campaign_audit_log`, `campaign_mail_log`
  - `steam_link_change_requests`
- **New columns**: `campaigns.mechanic` and `campaign_outcomes.kind` are the extension points. Only `wheel` and `points` are implemented.
- **No IP storage**: there is no `ip` column and no IP flags (GDPR).
- **Existing table changed**: `notifications.actor_id` becomes nullable. This is the only change to an existing table; it relaxes a constraint and nothing else.
