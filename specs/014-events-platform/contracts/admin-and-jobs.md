# Contract: Admin panel and background jobs

**Feature**: `014-events-platform` | **Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md) | **Mechanic interface**: [mechanic-interface.md](./mechanic-interface.md)

**General rules**
- Every admin action handler is wrapped so a thrown error becomes an AdminJS notice, never an uncaught exception (the production crash caveat).
- Every action has a unit test in `api/tests/unit/admin-events.test.js`.
- There is no audit log. A rejected or annulled award keeps its `reason`.
- Every date and time is entered and shown in Moscow time, labelled «(МСК)», in the event form and in «Настроить» alike (FR-014).

## AdminJS resources

| Resource | List / show | Edit | Custom actions |
|---|---|---|---|
| Event | title, slug, mechanic, frontend, phase (computed), dates | title, slug, description, mechanic (on create only; enum select), frontend (select over `FRONTENDS` of the event's mechanic), the three dates («Выбрать игру до» for `claim_ends_at`). Every save goes through the before hook | `configure`, `queue` |
| Participant | event, user, Steam link (derived), steam_id, joined, a link to their awards | none | — |
| Award | event, user, reward title and cap, status, game link, Steam link | none | `deliver`, `reject`, `forfeit`, `changeSteamProfile` |
| Mechanic resources | points: «Очки» (participant, points, reached at; sortable by points) and «Ходы» (event, user, day, outcome, points, time) | none | — |

`new`, `delete` and `bulkDelete` are disabled everywhere except `new` on Event.

### Event before hook (default `new` and `edit`)

On the merged record:
1. `slug` through `eventSlugSchema` (format, reserved paths, uniqueness); `mechanic` from the enum; `frontend` must be a `FRONTENDS` key of the event's mechanic.
2. Dates arrive as UTC instants: the «(МСК)» field converts on the client (`admin-date-msk.jsx`), so the server never reinterprets them. Then the date order, the readiness check when `starts_at` is set, and the after-the-start limits (data model).
3. Clears the event cache.

## Event actions

### `configure` — «Настроить»

One editor before and after the start, drawn from descriptors:
- **Правила** — the mechanic's `adminForm`. Points: allowance; outcome rows (label, points, weight, jackpot; chance shown as weight ÷ sum, %); **Награды** rows (title, cap in €, and either «За очки» with a threshold or «За место» with a rank); top list size (0–50). After the start everything here is read-only except the top list size.
- **Условия участия** — «Зарегистрирован до (МСК)», minimum shouts.

On save: the mechanic's `configSchema` for `game_config`, the shell schemas for the rest, then readiness and the after-the-start rules on the merged event. After the start the server refuses any `game_config` change outside `editableAfterStart`. Writes `game_config` and `eligibility` in one transaction and clears the caches. Field errors come back in Russian, per field.

### `queue` — «Очередь призов»

Shown once awards are fixed, in every phase after that. Lists the event's `pending_choice | chosen | rejected` awards, highest `reward.cap_minor` first, then `created_at`, with: reward title and cap, game link, the participant's Steam link, and the action buttons below. The hint reads «Проверьте цену в Steam перед «Подарено»; если игра дороже лимита — «Отклонить»». The system checks no prices.

## Award actions

Admin award actions do not depend on the phase, except «Отклонить».

- **`deliver` — «Подарено»**: requires `chosen`. Sets `delivered`, `delivered_at`; notification `event_award_delivered`.
- **`reject` — «Отклонить»**: requires `chosen`, a reason of 3–300 characters, and phase `claiming` (afterwards refused: «Событие закрыто — пользователь уже не сможет выбрать другую игру. Подарите или аннулируйте приз»). Sets `rejected` and the reason; notification `event_award_rejected`.
- **`forfeit` — «Аннулировать»**: requires a non-final status and a reason of 3–300 characters. Sets `forfeited` and the reason; notification `event_award_forfeited`. The reward goes to nobody.
- **`changeSteamProfile` — «Сменить профиль Steam»**: requires a non-final award. The link goes through the join validation, including the 409. Updates the participant's `steam_id`.

## Background jobs (workers)

### `event-phase` (queue `event-phase`, every minute)

For each event with `starts_at` set, one step, in its own transaction under the exclusive `evfix:<event_id>` advisory lock and guarded by its marker (FR-039):

**Fix awards** — `now ≥ ends_at`, `awards_fixed_at IS NULL`. Every play and join holds the same lock shared, so fixing waits for plays and joins in flight. Events are fixed one by one; one that fails is logged and retried next minute without holding back the others.

1. Call the mechanic's `computeAwards` (TS copy, `workers/src/mechanics/<name>.ts`): participants not banned and not the system account, in the ranking order; top places by `top_rank`, then each other participant's highest `min_points` reached; one award each.
2. Create each award as `pending_choice` with `reward` copied.
3. Insert `event_award_pending` notifications with `payload: { event_award_id }`.
4. Set `awards_fixed_at`.

The job never changes an award after creating it: there are no deadline steps. After `claim_ends_at` the page is read-only (`delivering`) while awards are open and hidden once all are final; the admin closes them by hand.

A missed minute is caught up on the next tick.
