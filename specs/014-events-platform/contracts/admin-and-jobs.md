# Contract: Admin panel and background jobs

**Feature**: `014-events-platform` | **Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md)

**General rules**
- Every admin action handler is wrapped so that a thrown error becomes an AdminJS error notice and never an uncaught exception (the production crash caveat).
- Every action has a unit test in `api/tests/unit/admin-events.test.js`.
- There is no audit log. A rejected or annulled award keeps its `reason`.

## AdminJS resources

| Resource | List / show | Edit | Custom actions |
|---|---|---|---|
| Event | title, slug, frontend, phase (computed), dates | title, slug, description, frontend (select over `FRONTENDS`), dates. The `jsonb` fields are not shown. Every save goes through the Event `before` hook below | `configure`, `queue` |
| Prize | per event: kind, title, rule, cap, store country, quantity/remaining, retired | only through `configure` | — |
| Participant | event, user, points, place, Steam link, steam_id, joined | none | `actions` (redirect to the filtered Action list) |
| Action | event, user, period_key, points_delta, result, created_at | none (read-only) | — |
| Award | event, user, prize, status, choice, price, target | none | `deliver`, `reject`, `forfeit`, `changeSteamProfile` |

`new`, `delete` and `bulkDelete` are disabled on every resource except `new` on Event. Events are never deleted; an event is stopped by moving `ends_at` to now.

### Event `before` hook (default `new` and `edit`)

The default AdminJS form is not a way around the rules. On every `new` and `edit` the hook, on the merged record:

1. validates `slug` with `eventSlugSchema` (format, uniqueness, reserved site paths) and `frontend` against `FRONTENDS`
2. runs the date validation, the readiness validation when `starts_at` is set, and the after-the-start limits (data model)
3. clears the event cache

Errors come back as AdminJS field errors in Russian.

## Actions

### `configure` (Event record) — «Настроить»

One editor, before and after the start. Opens the custom component `admin-event-editor.jsx`. It shows these sections, rendered from `getMechanic(mechanic).adminForm` and the platform descriptors:

- **Правила**: allowance, and the outcome rows (label, points, weight, jackpot). It shows each outcome's chance as weight ÷ sum, in %. Read-only once `now ≥ starts_at`.
- **Участие**: top list size (0 to 50; 0 hides it), gifting profile link.
- **Условия участия**: «Зарегистрирован до» (a date and time), minimum shouts.
- **Призы**: rows with kind, title, rule (milestone threshold or top rank), cap and currency, store country (for `steam_gift`, default NL), quantity.

On save, the handler validates all sections with their Zod schemas, then the date, readiness and after-the-start rules on the merged event (data model). The server rejects any `game_config` change after the start, whatever the form sent. Then, in one transaction:

- writes the event's `game_config`, `eligibility`, `gifting_profile_url` and `top_list_size`
- upserts the prize rows by `id`: an existing prize is updated, a new one is created with `remaining = quantity`, and a prize missing from the form gets `retired_at` (before the start only). No prize row is ever deleted (§III)
- clears the event cache

Field errors come back in Russian, per field. There is no confirmation diff and no change reason.

### `queue` (Event record) — «Очередь призов»

Redirects to the Award list, filtered by the event, with statuses `chosen | rejected | pending_choice`. The list is sorted by `price_cap_minor DESC`, then `created_at`. The list shows:

- the game link, and the last price against the cap
- an over-cap marker, or «Цена не проверена»
- the target Steam URL

The shown price is the one saved at choice time. Before «Подарено» the admin checks the live price on Steam and uses «Отклонить» if it is now over the cap.

### Award actions

- **`deliver`** — «Подарено»
  - Requires `status = chosen` and `now < claim_ends_at`.
  - Sets `delivered_at` and the status `delivered`.
  - Sends the notification `event_award_delivered`.
- **`reject`** — «Отклонить»
  - Requires `status = chosen` and a reason of 3 to 300 characters.
  - Sets the status `rejected` and the reason.
  - Sends the notification `event_award_rejected`.
- **`forfeit`** — «Аннулировать»
  - Requires a non-final status and a reason of 3 to 300 characters.
  - Sets the status `forfeited`, `forfeit_reason = admin` and the reason, and returns one unit to a limited prize's `remaining`.
  - Sends the notification `event_award_forfeited`. The prize does not move to anyone.
- **`changeSteamProfile`** — «Сменить профиль Steam»
  - The new link goes through the same validation as joining (events API contract), including the 409 on a `steam_id` already in the event.
  - Updates the participant's `kind_data` and `steam_id`, and `target` on every non-final award of that participant.

Any other status change is refused, as listed in the data model's transitions.

## Background jobs (workers)

### `event-phase` (queue `event-phase`, every minute: `* * * * *`)

For each event whose `starts_at` is set:

1. **Fix awards**, when `now ≥ ends_at` and `awards_fixed_at IS NULL`. In one transaction, under the exclusive `pg_advisory_xact_lock(hashtextextended('evfix:' || event_id, 0))`. Every `act` transaction holds the same key in shared mode, so fixing waits for any action still in flight at the boundary:
   1. List the participants who are eligible now.
   2. Rank them.
   3. Assign the top-place prizes by rank.
   4. Give every other participant at or above a threshold their highest milestone prize, one award per participant. Stock is taken atomically for limited prizes; when stock is out, the participant falls to the next lower milestone that has stock, or gets nothing.
   5. Create the awards as `pending_choice`, with `target` copied from `kind_data`.
   6. Insert an `event_award_pending` notification for each award, with `payload: { event_award_id }`.
   7. Set `awards_fixed_at`.
2. **Forfeit unclaimed**, when `now ≥ claim_ends_at`, `awards_fixed_at IS NOT NULL` and `unclaimed_forfeited_at IS NULL`:
   1. Set every `pending_choice | chosen | rejected` award to `forfeited`, `forfeit_reason = claim_expired`, returning stock. No notification.
   2. Set `unclaimed_forfeited_at`. The event is now hidden.

Both steps are idempotent through their markers (FR-039). On a later tick, a missed minute is simply caught up.
