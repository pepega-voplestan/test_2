# Quickstart & Validation: Winter Sale Wheel

How to run the feature locally and prove it works. Shapes and rules live in [data-model.md](./data-model.md) and [contracts/](./contracts/), so this guide only references them.

## Prerequisites

- Local dev set up as usual (`make install`, Postgres and Redis running). See `docs/testing.md` and `docs/infra.md`.
- New env vars, added to `.env` / `.env.dev` and the Compose files:
  - `CAMPAIGN_ALERT_EMAIL`: admin alert address. In production, `admin@vopley.net`. Leave it unset locally so alerts are logged to the console.
  - The existing `RESEND_API_KEY` is now also read by the workers. Leave it unset locally.
- Migrations apply on API start (`api/scripts/start.sh`). To apply them by hand: `cd api && npx prisma migrate deploy`.

## Automated checks

```sh
make test          # API: wheel routes, eligibility, claim state machine, socials hook, admin actions, notifications actor=null
make test-workers  # campaign-tick: lock/close idempotency, grand prize + tie-break, scheduled mail dedupe, timing flags
make test-web      # plural helper (очко/очка/очков), progress maths, store-URL client guard
```

Expected: everything passes. Cover these rules in particular:

- **One spin per day under concurrency.** Fire two parallel spins: exactly one 200 and one 409.
- **Ban and eligibility.** A banned user, an account registered after the cutoff, an account without a shout before the cutoff, and an account without a Steam link each get 403 with the right `reason`.
- **One Steam account per event.** The same steamID64 linked via `/id/…` and `/profiles/…` gives a second participant 403 `steam_account_taken`.
- **Final states.** Every illegal claim transition is refused, including any change out of `delivered`.
- **Idempotent lock.** Running the lock twice leaves an identical state and produces one set of notifications.
- **Email outage.** With the Resend client throwing, spin, claim and admin actions still succeed and the failure is logged.

## Manual end-to-end (dev)

**Time travel**: before 17 Dec, shift the seeded event's dates relative to now with SQL against the dev database. Do this only in dev; the admin UI correctly refuses edits once the event has started.

```sql
UPDATE campaigns SET
  play_starts_at = now() - interval '1 day',
  play_ends_at = now() + interval '1 hour', lock_at = now() + interval '1 hour',
  choice_deadline_at = now() + interval '2 hours', repick_deadline_at = now() + interval '3 hours',
  sale_ends_at = now() + interval '4 hours'
WHERE slug = 'winter-2026';
```

1. **Visibility**: logged out, there is no header link and `/wheel` redirects to login. `GET /api/v1/wheel` returns 401.
2. **Ineligible user**: log in as an account created today. The page explains why it can't spin, and the spin button is disabled.
3. **Spin**: log in as an eligible user with a Steam link. Spin once: the wheel settles on the returned outcome, and points, the progress bar and the history update. A second spin (and a second tab) gets «Следующее вращение — завтра в 00:00 МСК».
4. **Unlock and claim**: give the user points (insert spins on earlier `day` values in SQL), then spin past 300. «Вы открыли подарок до 5 €» appears. Submit a non-store URL: rejected. Submit a store URL: saved and canonicalized.
5. **Steam change**: edit the Steam link on the profile. The profile shows the new link, the claim still targets the snapshot, and a pending request appears in AdminJS. The console shows the admin alert and the user email.
6. **Jackpot**: temporarily set the jackpot weight to 1000 in dev SQL and spin with a second account. Every logged-in tab shows «Игрок {username} сорвал джекпот!».
7. **Lock**: set `lock_at = now() - interval '3 minutes'` (the lock waits 2 minutes after `lock_at`) and trigger `campaign-tick` (wait 5 minutes or add a job manually). Claims become `locked` and the top scorer is marked as grand prize. Users with no game get the pick-a-game notification. The «Уровни зафиксированы» email is logged once, even after a second tick.
8. **Admin queue**: open AdminJS → CampaignClaim. Run «Проверить цену» (EUR price with an over-cap flag), then «Профиль проверен» on the 30 €/grand claim, then «Вручено». The user sees a live notification. «Вернуть» with a reason lets the user re-pick, and the re-pick alert is logged.
9. **Close**: set `sale_ends_at = now()` and tick. Undelivered claims become `forfeited`, and delivered ones are unchanged.
10. **Overview**: the AdminJS page «Колесо» shows players, spins today, users per tier, the leader, expected cost and pending approvals.

## Pre-launch operational check (not software)

- [ ] Send a real gift from the EUR gifting account to an RU account and a KZ account, with a friend request first. Record the outcome in the design doc.
- [ ] Set `gifting_steam_url` on the event to the official gifting profile.
- [ ] Set `CAMPAIGN_ALERT_EMAIL=admin@vopley.net` in production and confirm that one test alert arrives.
