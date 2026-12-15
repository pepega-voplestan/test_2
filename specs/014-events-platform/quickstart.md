# Quickstart: validating the events platform

**Feature**: `014-events-platform` | **Contracts**: [events-api.md](./contracts/events-api.md), [admin-and-jobs.md](./contracts/admin-and-jobs.md) | **Data model**: [data-model.md](./data-model.md)

This is a validation guide, not an implementation. Each scenario names the spec items it proves.

## Prerequisites

- Local dev environment set up as for `npm run dev` (Postgres, Redis, env vars), or `make local`.
- Migrations applied on a reset local DB (`cd api && npx prisma migrate reset`). The migration creates the system account «Администрация» and the winter event `winter-sale-2026` as a draft with no dates.
- Workers running (`cd workers && npm run dev`), so that the `event-phase` job ticks.
- An admin login for `/admin`, and three test users:
  - A: registered before the event's cutoff, with at least 1 shout
  - B: registered after the cutoff
  - C: eligible, used to test the shared Steam profile
- Two Steam profile links of the form `https://steamcommunity.com/profiles/7656119XXXXXXXXXX`, and one `https://steamcommunity.com/id/<name>` link.

## Automated checks

```sh
make test          # API: unit + integration, including events-*.test.js and admin-events.test.js
make test-workers  # event-phase, eligibility cases
make test-web      # useRoute event routes, frontend registry drift, wheel front end, plural helper
```

These must pass, along with `tsc` and eslint in api and web.

## Manual scenarios

### 1. Configure the seeded event; it goes live by itself (US3; FR-011, FR-012, FR-044, FR-057)

1. In `/admin`, open «Зимняя распродажа», then «Настроить». Check that the nine default outcomes, three milestone prizes and one top-place prize are there, and that each chance shows as a %.
2. In the event edit, set `starts_at` only and save. **Expect**: refused, naming the missing end, «Получить приз до», the «Зарегистрирован до» value and the gifting profile link.
3. Set `ends_at` before `starts_at`. **Expect**: refused with a Russian message about the date order.
4. In «Настроить», set «Зарегистрирован до» to tomorrow and a gifting profile link. Then set the dates for a short local run:
   - `starts_at` = now + 2 min
   - `ends_at` = now + 12 min
   - `claim_ends_at` = now + 25 min

   **Expect**: saved. Before `starts_at`, `/winter-sale-2026` shows «Не найдено». After it, `/winter-sale-2026` and `/events/winter-sale-2026` open the wheel for a logged-in user.
5. After the start, change an outcome's weight in «Настроить». **Expect**: the rules section is read-only, and a forged request that changes `game_config` is refused by the server. Raising a prize's cap and changing the top list size are saved. Moving `starts_at` is refused.
6. Set the event's `frontend` to a name the web does not know (directly in the DB). **Expect**: «Оформление события не найдено» and a `console.error`, not the generic page.
7. Open `/events/no-such-event` and `/no-such-path`. **Expect**: «Не найдено» with a link to the feed.

### 2. Join and play (US1, US5; FR-015 to FR-027, FR-041, FR-042)

1. As user A, open `/winter-sale-2026`. **Expect**: a Steam profile field and «Участвовать», no spin button.
2. Submit the `/id/<name>` link. **Expect**: refused, with the hint on where to find the `profiles/7656119…` link.
3. Submit a `profiles/` link. **Expect**: joined; the wheel appears.
4. Spin. **Expect**: the wheel settles on the outcome the server returned, and the points and progress update.
5. Spin again, then quickly click twice. **Expect**: refused, and «Следующая попытка через …» counts down to 00:00 MSK.
6. Replay the first request with the same `idempotency_key` (browser devtools, "Copy as fetch"). **Expect**: the same result, with `replayed: true` and no new row in the Action list.
7. As user C, join with A's profile link (with or without a trailing slash). **Expect**: 409 «Этот профиль Steam уже участвует». Join with the second link. **Expect**: joined.
8. As A, change the link to a new `profiles/` link during the active phase. **Expect**: saved.
9. As user B, open the page. **Expect**: the Russian reason (registered too late), and joining is refused.
10. Log out and open `/winter-sale-2026`. **Expect**: the login is required.

### 3. Fix, choose, deliver (US2, US4; FR-030 to FR-039, FR-046, FR-047, FR-050)

1. Raise A's points above the first milestone: insert actions with a test helper, or use a test event whose outcome is +300.
2. Wait for `ends_at` and the next `event-phase` tick. **Expect**:
   - one `pending_choice` award for A
   - a notification «Администрация: вы выиграли…» in the dropdown, linking to `/winter-sale-2026`
3. As A, try to change the Steam link. **Expect**: refused (410).
4. As A, save a Steam store game link over the cap. **Expect**: refused with «Игра стоит X €, лимит — 5 €». Save a cheap one. **Expect**: saved, with the price shown.
5. Admin «Очередь призов», then «Отклонить» with a reason. **Expect**: A sees the reason, gets a notification, and can re-pick.
6. A re-picks. The admin uses «Сменить профиль Steam» on the award with C's link. **Expect**: 409. With a fresh `profiles/` link. **Expect**: the award's target changes. Then «Подарено». **Expect**: delivered, notified, and final. Any further transition is refused.
7. On another award, «Аннулировать» with a reason. **Expect**: forfeited, the owner is notified with the reason, and a limited prize's `remaining` goes up by one.
8. Wait for `claim_ends_at`. **Expect**: the remaining undelivered awards, including rejected ones, become `forfeited` (`claim_expired`) with stock returned, the event shows «Не найдено», and running the job again changes nothing.

### 4. Hard stop (FR-013, US5 scenario 6)

With an event whose `ends_at` is within the next minute, keep spinning in a loop until after `ends_at`. **Expect**: every request after `ends_at` gets `410` with `phase: "claiming"`, and no action has `created_at ≥ ends_at`.

### 5. Stopping early

During the active phase, set `ends_at` to now in the event edit. **Expect**: saved; spins are refused with `410`, and awards are fixed on the next tick. A value up to 5 minutes in the past is saved as now (stop now); 10 minutes in the past is refused.

### 6. SSE stream unaffected

`curl -i localhost:3000/api/v1/events`, as a guest. **Expect**: `401 { "error": "Unauthorized" }`, the same as before the feature.

### 7. Action-log audit (SC-003)

Run after the scenarios above. Both queries must return no rows: the first lists anyone
who got more actions in one period than the allowance, the second any action recorded at
or after the hard stop.

```sql
-- More actions in one period than per_period allows.
SELECT a.event_id, a.user_id, a.period_key, count(*) AS actions,
       (e.game_config #>> '{allowance,per_period}')::int AS per_period
FROM event_actions a
JOIN events e ON e.id = a.event_id
GROUP BY a.event_id, a.user_id, a.period_key, e.game_config
HAVING count(*) > (e.game_config #>> '{allowance,per_period}')::int;

-- Actions recorded at or after ends_at.
SELECT a.id, a.event_id, a.user_id, a.created_at, e.ends_at
FROM event_actions a
JOIN events e ON e.id = a.event_id
WHERE e.ends_at IS NOT NULL AND a.created_at >= e.ends_at;
```
