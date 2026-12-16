# Quickstart: validating the events feature

**Feature**: `014-events-platform` | **Contracts**: [events-api.md](./contracts/events-api.md), [admin-and-jobs.md](./contracts/admin-and-jobs.md), [mechanic-interface.md](./contracts/mechanic-interface.md) | **Data model**: [data-model.md](./data-model.md)

A validation guide, not an implementation. Each scenario names the spec items it proves.

## Prerequisites

- `make local` (or `npm run dev` with Postgres, Redis and env vars), on a reset local DB (`cd api && npx prisma migrate reset`). The migration creates «Администрация» and the draft `winter-sale-2026`.
- Workers running, so `event-phase` ticks every minute.
- An admin login for `/admin`, and test users:
  - A: registered before the cutoff, with at least 1 shout
  - B: registered after the cutoff
  - C: eligible, for the shared Steam profile test
- Two `https://steamcommunity.com/profiles/7656119XXXXXXXXXX` links and one `https://steamcommunity.com/id/<name>` link.

## Automated checks

```sh
make test          # API unit + integration (events-*, admin-events, points mechanic, awards cases)
make test-workers  # event-phase, points awards cases
make test-web      # routes, front-end registry and mechanic drift, wheel, plurals
```

Plus `tsc` (web, workers), eslint (api, web), and `npx prisma migrate diff --from-migrations prisma/migrations --to-schema-datamodel prisma/schema.prisma` reporting no difference.

## Manual scenarios

### 1. Configure the seeded event; it goes live by itself (US3; FR-004, FR-004a, FR-009, FR-011, FR-012, FR-014, FR-057)

1. In `/admin`, open «Зимняя распродажа» → «Настроить». **Expect**: nine outcomes with chances in %, four rewards (three «За очки», one «За место»), top list 10.
2. Set only `starts_at` and save. **Expect**: refused, naming the missing dates, «Зарегистрирован до» and the gifting link.
3. Set `ends_at` before `starts_at`. **Expect**: refused (date order).
4. In «Настроить», set «Зарегистрирован до (МСК)» to yesterday 12:00 and a gifting link. **Expect**: shown back as 12:00 МСК. Then set, in МСК: `starts_at` now + 2 min, `ends_at` + 12, `claim_ends_at` + 20. **Expect**: saved; «Не найдено» before the start; the wheel at `/winter-sale-2026` and `/events/winter-sale-2026` after it.
5. After the start: change an outcome weight or a reward cap. **Expect**: read-only in the form, and a forged request is refused. Change the top list size. **Expect**: saved.
6. Choose a front end of another mechanic (forged request). **Expect**: refused. Set an unknown `frontend` directly in the DB. **Expect**: «Оформление события не найдено» and a `console.error`.
7. Open `/events/no-such-event` and `/no-such-path`. **Expect**: «Не найдено» with a link to the feed.

### 2. Join and play (US1, US5; FR-015 to FR-027, FR-041, FR-042)

1. As A, open the page. **Expect**: the Steam field and «Участвовать», no spin button.
2. Submit the `/id/` link. **Expect**: the hint. Submit a `profiles/` link. **Expect**: joined with 0 points; «Очки» in the admin has a row for A.
3. Spin. **Expect**: the wheel settles on the server's outcome; points and progress update.
4. Spin again; double-click. **Expect**: refused; «Следующая попытка через …» counts to 00:00 МСК.
5. Replay the first request with the same `idempotency_key`. **Expect**: the same result, `replayed: true`, no new row in «Ходы».
6. As C, join with A's link (with or without a trailing slash). **Expect**: 409. With the second link: joined.
7. As A, change the link while active. **Expect**: saved.
8. As B: the Russian reason; joining refused. Logged out: login required.

### 3. Fix, choose, deliver, deadlines (US2, US4; FR-030 to FR-039, FR-046, FR-047, FR-050)

1. Raise A's points above 300 (a test event with a +300 outcome, or the seeding script).
2. After `ends_at` and a tick. **Expect**: one `pending_choice` award for A, copied reward «Игра до 5 €»; a notification linking to `/winter-sale-2026`. The award matches A's place in the top list.
3. As A, try to change the Steam link. **Expect**: refused (410).
4. As A, save a link that is not a Steam store game page. **Expect**: refused. Save a store link. **Expect**: saved, shown with the cap; no request goes to Steam.
5. Admin opens the queue: the game link, the cap, the Steam link and the «Проверьте цену…» hint. «Отклонить» with a reason. **Expect**: A is notified and can re-pick.
6. «Сменить профиль Steam» with C's link. **Expect**: 409. With a fresh link: the queue shows the new profile.
7. Leave one award with no choice, one rejected without a re-pick, and one chosen and not delivered.
8. After `claim_ends_at` and a tick. **Expect**: no award changes status; all three are still in «Очередь призов»; as A the page shows «Выдача призов», read-only, with «Выбор игры закрыт»; notification links still open it.
9. «Отклонить» on the chosen award. **Expect**: refused with «Событие закрыто…». «Подарено» on it and «Аннулировать» (with a reason) on the other two. **Expect**: all work; the owners are notified; A's page shows each new status.
   After the last one: the page shows «Не найдено» and the notifications about the event have no link.
10. Run the job again. **Expect**: nothing changes.

### 4. Hard stop (FR-013)

With `ends_at` within a minute, spin in a loop past it. **Expect**: every request after `ends_at` gets `410` with `phase: "claiming"`; no spin has `created_at ≥ ends_at`.

### 5. Stopping early

During the active phase, set `ends_at` to now. **Expect**: saved; spins refused with `410`; awards fixed on the next tick. Up to 5 minutes in the past is saved as now; 10 minutes is refused.

### 6. SSE stream unaffected

`curl -i localhost:3000/api/v1/events` as a guest. **Expect**: `401 { "error": "Unauthorized" }`.

### 7. Spin-log audit (SC-003)

All three queries must return no rows.

```sql
-- More spins in one day than per_period allows.
SELECT s.event_id, s.user_id, s.period_key, count(*) AS spins,
       (e.game_config #>> '{allowance,per_period}')::int AS per_period
FROM event_points_spins s
JOIN events e ON e.id = s.event_id
GROUP BY s.event_id, s.user_id, s.period_key, e.game_config
HAVING count(*) > (e.game_config #>> '{allowance,per_period}')::int;

-- Spins recorded at or after ends_at.
SELECT s.id, s.event_id, s.user_id, s.created_at, e.ends_at
FROM event_points_spins s
JOIN events e ON e.id = s.event_id
WHERE e.ends_at IS NOT NULL AND s.created_at >= e.ends_at;

-- A score that is not the sum of the participant's spins (FR-025).
SELECT sc.event_id, sc.user_id, sc.points, coalesce(sum(s.points), 0) AS spins_total
FROM event_points_scores sc
LEFT JOIN event_points_spins s ON s.event_id = sc.event_id AND s.user_id = sc.user_id
GROUP BY sc.event_id, sc.user_id, sc.points
HAVING sc.points <> coalesce(sum(s.points), 0);
```
