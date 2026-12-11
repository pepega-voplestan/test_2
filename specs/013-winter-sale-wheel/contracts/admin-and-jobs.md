# Contract: Admin panel, scheduled job, emails

## AdminJS (`api/src/admin.js`)

Every custom handler wraps its body in try/catch and returns an AdminJS notice. An uncaught error exits production (quality gate). Every mutating action writes `campaign_audit_log` with `actor = currentAdmin.email` (FR-036).

| Resource | Actions | Rules |
|---|---|---|
| Campaign, CampaignOutcome, CampaignTier | Default edit and show. No delete | `edit` and `new` are accessible only while `now < play_starts_at` (FR-035). Saving validates that outcome weights sum to 1000 and that event dates are in order. An `after` hook on new/edit writes `campaign_audit_log` with before/after values (FR-036) |
| CampaignClaim | list (default filter `status ∈ {locked, sent_back}`, sorted by tier desc, grand prize first), show, **«Проверить цену»**, **«Профиль проверен»** (note), **«Вручено»**, **«Вернуть»** (reason), **«Передать главный приз следующему»** | Transitions only through the claim-state helper (FR-022). «Вручено» requires `steam_app_id`, `profile_checked_at` for the 30 € tier and the grand prize (FR-034), and an owner who is not banned. «Вручено» and «Вернуть» notify the user (in-app + live) |
| SteamLinkChangeRequest | list (pending first), **«Одобрить»**, **«Отклонить»** | Approve is refused if the new `steam_key` is taken in the event |
| CampaignFlag | list, **«Закрыть»** | Advisory only. Never changes eligibility |
| CampaignPlay, CampaignParticipant, CampaignAuditLog, CampaignMailLog | list and show only | No edit, no delete (FR-014, FR-044) |
| Page **«Колесо»** (custom component `admin-wheel.jsx`) | Read-only overview | Players, spins today, users per tier, current leader, expected cost so far, jackpots hit, pending approvals and open flags, with links to the filtered lists |

The queue row columns are: user, tier/cap (or «Главный приз до 100 €»), game link, last EUR price with an over-cap flag, price checked at, Steam target URL, a «Заблокирован» marker when the owner is banned, profile check (note), status, and reason.

## Scheduled job: `campaign-tick` (workers)

- **Queue**: `campaign-tick` in `workers/src/queues.ts` (attempts 3, exponential backoff).
- **Scheduler**: `*/5 * * * *` in `workers/src/scheduler.ts`.
- **Processor**: `workers/src/jobs/campaign-tick.ts`, registered in `workers/src/index.ts`.

Each run handles every non-closed event and does whatever is due, idempotently (FR-042, R9):

| Due when | Step | Guard |
|---|---|---|
| `now ≥ lock_at + 2 min` and `locked_at IS NULL` | **Lock**, in one transaction: re-check the shout rule; for every eligible participant with ≥300 points, upsert the claim to `locked` with tier and `steam_url`; mark the grand prize (top rank, tie by earliest latest-spin); create `campaign_claim_pick_game` notifications for claims with no game; set `locked_at`; audit `lock` | Prisma `updateMany({ where: { id, locked_at: null } })` must return `count === 1` |
| `now ≥ sale_ends_at` and `closed_at IS NULL` | **Close**: `open`, `locked` and `sent_back` become `forfeited`; set `closed_at`; audit `close` | Same `updateMany` pattern on `closed_at` |
| Moscow time ≥ 10:00 on a spin day | Daily digest email | `campaign_mail_log (event, 'digest', <date>)` |
| `locked_at` set | «Уровни зафиксированы» email | `(event, 'locked', 'once')` |
| `now ≥ choice_deadline_at` | «Дедлайн выбора прошёл» email | `(event, 'deadline', 'once')` |
| `now ≥ sale_ends_at − 3h` | «Осталось 3 часа» email | `(event, 'three_hours', 'once')` |
| Spinning phase | Timing-cluster scan (same minute on ≥5 days) creates `campaign_flags(kind='timing')` and alerts on new flags | Unique `(event, kind, key)` |

If the lock or close step fails, the job throws, which triggers BullMQ retries. After the final attempt it sends one admin alert, «Сбой шага блокировки» or «Сбой шага закрытия», de-duplicated through `campaign_mail_log` (`fail_lock:once` / `fail_close:once`).

## Emails

**Transport**: Resend (`api/src/email.js`, plus a new `workers/src/helpers/wheel-mail.ts`). Without `RESEND_API_KEY` or `CAMPAIGN_ALERT_EMAIL`, messages are logged only. Sends are fire-and-forget after the database commit, failures are logged, and nothing retries in a loop (FR-041).

**Admin alerts → `CAMPAIGN_ALERT_EMAIL`** (production: `admin@vopley.net`; subject prefix «[Колесо] »; the body links to the AdminJS record):

| Trigger | Sent from | Subject |
|---|---|---|
| Steam link change request | API (socials hook) | «[Колесо] Запрос смены Steam: {username}» |
| Jackpot or super-jackpot | API (spin) | «[Колесо] Джекпот +{points}: {username}» |
| New IP flag | API (spin) | «[Колесо] Общий IP: {n} аккаунтов» |
| New timing flag | Worker | «[Колесо] Синхронные вращения: {usernames}» |
| Re-pick after send-back (3–4 Jan) | API (claim) | «[Колесо] Новая игра после возврата: {username}» |
| Lock or close step failed (once per step, via `campaign_mail_log`) | Worker | «[Колесо] Сбой шага блокировки» / «[Колесо] Сбой шага закрытия» |
| Daily digest, 10:00 MSK | Worker | «[Колесо] Сводка за {date}» |
| Tiers locked | Worker | «[Колесо] Уровни зафиксированы» |
| Choice deadline passed | Worker | «[Колесо] Дедлайн выбора: {n} подарков на {sum} €» |
| 3 hours left | Worker | «[Колесо] До конца распродажи 3 часа: не отправлено {n}» |

**User emails → `users.email`**, only when the user has one (FR-028):

| Trigger | Subject |
|---|---|
| Claim created or game changed | «Вопли: подарок в «Зимнем колесе» сохранён» |
| Steam link change while participating | «Вопли: изменена ссылка на Steam» |
