# 014 review changes: implementation prompt

> **Folded into the spec on 2026-12-16.** [spec.md](./spec.md), [data-model.md](./data-model.md) and [contracts/](./contracts/) now describe the end state; this file is the record of how the decisions were reached.

Source: engineer review of PR #182, the owner's decisions and the scope cut (2026-12-14). Everything below is decided; do not reopen it. Context: a small blog, one admin, rare events. Keep only what protects prizes and data or would be expensive to add later; cut the rest.

Implement on branch `014-events-platform` as follow-up commits to PR #182.

## Status (2026-12-15)

Implemented as Phase 10 of `tasks.md` (T078–T108). Every item below was checked against the code one by one. Tests: API 790, web 428, workers 110, all passing.

| Item | Status | Comment |
|------|--------|---------|
| Ground rules | Done | Migration edited in place; dev and test DBs reset; CRLF endings kept; docs via `/docs`; spec artifacts updated (Phase 10 instead of a "Review changes" phase). |
| Target shape | Done | 5 tables; `events` columns as listed; phases draft → active → claiming → hidden; admin actions as listed. |
| R1 payload | Done | `payload Json?`, one Zod shape per type. Addition: rejected and forfeited also store `reason`, because a re-pick clears the award's own reason (found in the manual run). |
| R2+R3 slug, frontend | Done | No `short_path`/by-path; reserved names on `eventSlugSchema`; `FRONTENDS` + web registry + drift test; unknown name shows «Оформление события не найдено». The admin field is an AdminJS `availableValues` select, not a custom component. |
| R4 mechanic_version | Done | Flat `getMechanic(name)`. |
| R5 status | Done | No status, publish or cancel; readiness check on every save that sets `starts_at`. |
| R6 timezone | Done | `EVENT_TIMEZONE` in `api/src/events/time.js`. No workers copy: the workers no longer use local time. |
| R7 claim_ends_at | Done | The job forfeits live awards (`claim_expired`, stock returned) and sets `unclaimed_forfeited_at`. |
| R8 Steam on the page | Done | Join and link change (active only); socials no longer read. The web shows the server's errors inline; no separate client-side validator. |
| R9 profiles only | Done | `/id/` refused with the hint; the admin uses the same validator. |
| R10 game_config | Done | Frozen after the start on the server; the editor shows the rules disabled. Fixed a key-order false positive. |
| R11 eligibility | Done | `registered_before` (strict timestamp) + `min_shouts`; 9 shared cases. |
| R12 flatten jsonb | Done | `gifting_profile_url`, `top_list_size` (0..50) columns; no `limits`/`settings`. |
| R13 rename | Done | `unclaimed_forfeited_at`. |
| R14 join_mode | Done | Join in `active` only; no registration phase. |
| R15 index | Done | Dropped. |
| S1 email | Done | Outbox, job, queue, `resend` dep and workers env removed; stale local Redis queue cleared. |
| S2 audit log | Done | Removed. |
| S3 disqualify/recalc | Done | Removed, with `in_winner_pool` and participant `status`; «Аннулировать» added. |
| S4 withdraw | Done | Removed. |
| S5 manual check | Done | Removed. |
| S6 bulk price check | Done | Removed; the price is still checked at choice time. |
| S7 draft choice | Done | Removed; choosing only while claiming. |
| S8 one editor | Done | One «Настроить»; after-start prize limits; stop-now clamp up to 5 min, to the DB clock. |
| S9 no cancel | Done | Stop by moving `ends_at`. |
| S11 steam_id unique | Done | `@@unique([event_id, steam_id])`; P2002 becomes 409. |
| S12 shouts cutoff | Done | All live shouts count. |
| What stays | Kept | Phase gate, idempotency, locks, ledger, statuses, price check, both prize rules, registries, fixing, notifications, rate limit. |
| Data and fixtures | Done | Seed, API fixtures, `event-db.ts` and the local seeding script updated (the script reran: 50 players, audit clean); removed-feature tests deleted. |
| Verification | Done | All listed tests exist and pass; manual run in local Docker recorded under T106 (spin result in 3.6 s). The run configured the seeded event; creating a new event was covered by tests only. |
| Open points | Kept as planned | `/<slug>` alias stays; link edit during `active` allowed. |

## Ground rules

- The migration `20261213163236_add_events_platform` has never been applied outside local DBs. **Edit it in place**; do not add a second migration. Then `prisma migrate reset` the local dev and test DBs (standing consent: local DBs only).
- Many api files are CRLF. Preserve line endings; check with `git diff --ignore-cr-at-eol` before committing.
- Russian UI copy only. Zod for every input. Prisma for DB access.
- Docs (CLAUDE.md, docs/*.md) only through the `/docs` skill. Also update the spec artifacts: `spec.md` (Out of Scope gains everything cut here), `data-model.md`, `contracts/*.md`, `contracts/eligibility-cases.json`, `quickstart.md`, `tasks.md` (append a "Review changes" phase).
- The workers keep their own TS copies of some event logic (`workers/src/helpers/event-eligibility.ts`, `jobs/event-phase.ts`). Every schema or rule change below must land in both api and workers.
- Removing a feature means removing its code, columns, routes, admin actions, translations, tests and docs. Leave no dead flags.

## Target shape (after all changes)

- **Tables:** `events`, `event_prizes`, `event_participants`, `event_actions`, `event_awards`. Gone: `event_audit_log`, `event_email_outbox`.
- **`events` columns:** `id, slug (unique), title, description, mechanic, frontend (null), starts_at, ends_at, claim_ends_at, game_config jsonb, eligibility jsonb, gifting_profile_url (null), top_list_size, awards_fixed_at, unclaimed_forfeited_at, created_at, updated_at`.
- **Phases:** draft (`starts_at` null or not yet reached; invisible) → active → claiming (`ends_at` .. `claim_ends_at`) → hidden.
- **Admin, per award:** «Подарено», «Отклонить», «Аннулировать», «Сменить профиль Steam». **Per event:** «Настроить» (one editor), «Очередь призов». No publish action.

## Changes from the review

### R1. Notifications: `payload` jsonb instead of `event_award_id`
- Drop `notifications.event_award_id`, its FK and the Prisma relation. Add `payload Json?` (nullable; existing types leave it null).
- Event notifications write `payload: { event_award_id }`. The notification DTO builder (`api/src/routes/notifications.js` + `api/src/events/notify.js`) batch-loads awards by the ids in payloads and builds the same `event` DTO part as today (title, path, prize_title, reason, can_claim, game_name). A missing award means no `event` part, not a crash.
- Workers that create event notifications follow the same shape.
- Define a Zod or TS shape for the payload per type; this becomes the pattern for future notification types.

### R2 + R3. Drop `short_path`; explicit `frontend` field; no silent fallback
- Drop `events.short_path` and its unique index. `slug` stays `@unique` and is the only address.
- Routing: `/events/:slug` is canonical. Keep the top-level alias `/<slug>` (the user opens `/winter-sale-2026`): the web route calls `GET /events/:slug` directly and the `/events/by-path/:path` endpoint is removed. Move the reserved-path checks (`RESERVED_SHORT_PATHS`, `admin`/`workers` prefixes) from `shortPathSchema` onto `eventSlugSchema`. The notification DTO `path` becomes `/<slug>`.
- Add `events.frontend TEXT NULL`. Meaning: null → the generic `EventPage`; non-null → that front end, which **must** exist.
- The server owns the list of valid names: `api/src/events/frontends.js` exports `FRONTENDS = ["winter-wheel"]`. The admin field is a select over it (pattern: `EventMechanicField`), Zod-validated on save.
- Web: key `web/events/frontends.ts` by frontend name (`'winter-wheel': lazy(...)`) and look it up by `event.frontend`. An unknown non-null name renders an explicit Russian error state («Оформление события не найдено») and logs `console.error` with the name. It never falls back to the generic page.
- Add a web unit test that reads `api/src/events/frontends.js` as text and asserts that every name has a registry entry, so the lists cannot drift.

### R4. Drop `mechanic_version`
- Drop the column. The registry becomes `mechanics = { points }` (no version map); `getMechanic(name)`. Update every call site (`event-service`, `participation-service`, `gate`, admin editor, `mechanicOptions`).

### R5. Drop `status`; no publish timestamp (supersedes `published_at`; see S9)
- Drop `status` and the `cancelled` state. Do not add `published_at`: the row existing before its `starts_at` already is the draft. Time alone drives the phase.
- `getPhase`: `starts_at` null or in the future → `draft`; then active/claiming/hidden as below. Remove every `cancelled` branch (gate, DTOs, web, admin visibility checks, workers).
- No announcement before the start: drop `visible_from` and the `announced`/`not_visible` phases (gate, workers copy, `DATE_ORDER`/`DATE_LABELS` «Анонс с», admin date field, web phase texts, contracts). Draft is the only pre-start state.
- Remove the «Опубликовать» action. Its validation (game_config against the mechanic schema, at least one prize, date order, `claim_ends_at` present) runs server-side on every «Настроить» save that sets `starts_at`; a save with `starts_at` null may be incomplete. Otherwise a half-configured event would go live by itself at its start date.
- Every "is it visible" check (public list, `/events/:slug`, notifications, workers) goes through `getPhase`, never a stored flag.

### R6. Drop `timezone`; hardcode Moscow
- Drop the column. Add `EVENT_TIMEZONE = "Europe/Moscow"` in one place per package (`api/src/events/time.js`, and a workers equivalent). Used for the calendar-day allowance and date display.
- Remove it from the admin forms and the `timezone` property config.

### R7. One deadline after the end: `claim_ends_at` (supersedes "merge hidden_at into fulfil_ends_at")
- Drop `fulfil_ends_at` and `hidden_at`. `claim_ends_at` («Получить приз до») is the only date after `ends_at`.
  - Until it: users choose, change and re-pick games (pending_choice, chosen, rejected), and the admin delivers.
  - At it: `event-phase` forfeits every live award (`forfeit_reason = "claim_expired"`, stock returned), sets `unclaimed_forfeited_at`, and the event is hidden.
- Phase math in `gate.js` and the workers copy: `active → claiming → hidden`, boundary at `claim_ends_at`. `claim_ends_at` is required once `starts_at` is set and must be after `ends_at`.
- Remove the `fulfilment` phase everywhere: `choiceAllowed`, `requireEventPhase` call sites, web phase texts, contracts.

### R8. Steam profile entered on the event page; user socials no longer read
- Remove the eligibility rule `required_socials`. Events no longer read the `socials` table anywhere: remove `buildJoinData(socialRows)` and the socials lookup in `loadEligibilityContext`, in api and workers.
- **Joining = submitting a Steam profile link.** The event page shows a field «Ссылка на ваш профиль Steam, куда дарить подарок» plus «Участвовать». `POST /events/:slug/join { steam_url }` validates the link (R9), checks eligibility, and creates the participant. `act` requires an existing participant («Сначала укажите профиль Steam»).
- The user may change the link while the phase is `active` (`PUT /events/:slug/steam-profile`, same validation; uniqueness comes from the DB constraint in S11). After `ends_at`, only the admin «Сменить профиль Steam» action can change it.
- URL validation reuses the profile-socials logic (`validateSocialUrl("steam", …)` + `normalizeSocialUrl` in `api/src/helpers/socials.js`, and the matching web helper used by `ProfileSocials.tsx`), then applies R9. The web field uses the same inline error style as the profile editor.

### R9. Accept only `steamcommunity.com/profiles/<steamID64>`
- After the generic Steam validation, require the path `^/profiles/(7656119\d{10})/?$`. Reject `/id/<vanity>` with a Russian hint: «Нужна ссылка вида steamcommunity.com/profiles/7656119… — её видно в адресной строке, если в настройках Steam скрыт пользовательский адрес, или на steamid.io».
- The steamID64 is the identity. One account has exactly one such URL, so the two-URL bypass is closed by construction.
- Admin «Сменить профиль Steam» uses the same validator.

### R10. `config` → `game_config`; frozen after the start
- Rename the column and every reference (mechanic `configSchema` consumers, editor descriptors, DTOs, workers, tests, contracts).
- After `starts_at`, `game_config` is read-only: the editor shows the rules section disabled, and the save rejects any `game_config` change server-side.

### R11. Eligibility = `registered_before` + `min_shouts`
- With R8 and S12, the eligibility jsonb holds only `registered_before` (ISO timestamp) and `min_shouts`. Drop `min_account_age_days`.
- Check: `user.created_at < registered_before`, a plain timestamp comparison; no day counting, no timezone math, and the bar does not drift while the event runs.
- Update the evaluator (api + workers), `eligibility-cases.json`, the admin «Условия участия» form (a datetime field «Зарегистрирован до») and the refusal texts.

### R12. Flatten jsonb
- `eligibility` stays jsonb (R11). Remove `limits` (replaced by S11) and `settings` entirely.
- From `settings`, two values survive as columns: `gifting_profile_url TEXT NULL` and `top_list_size INTEGER NOT NULL DEFAULT 10` (0 hides the list; editable in «Настроить», also after the start). `join_mode` → R14; `allow_withdraw` → S4; `allow_disqualify` → S3.
- Update the admin platform-form descriptors, the editor, the event-state DTO and the web consumers.

### R13. Rename `forfeited_at` → `unclaimed_forfeited_at`
- Column, Prisma field, worker job, admin visibility checks, tests.

### R14. Drop `join_mode` and `registration_starts_at`
- Joining is always explicit (R8). The `registration` phase is removed; join is allowed in `active` only. Remove it from `gate.js`, the workers copy, `requireEventPhase` call sites, web phase handling and the contracts.

### R15. Drop `events_status_starts_at_idx`

## Scope cut (add back later as separate features when needed)

### S1. Remove email: outbox, Resend and the `event-email` worker
- Drop `EventEmailOutbox`, `notifier.enqueueEmail`, `workers/src/jobs/event-email.ts` and its queue, scheduler and index registration, and its tests.
- Revert the `RESEND_API_KEY` additions for workers (`.env.example` comment, docker-compose env lines) unless something else uses them.
- In-app notifications stay.

### S2. Remove the audit log
- Drop `EventAuditLog`, `api/src/events/audit.js`, every `writeAudit` call and the admin resource. A rejected or forfeited award keeps its `reason`; that is enough for disputes.

### S3. Remove disqualify / reinstate and «Пересчитать победителей»
- Remove `disqualify`, `reinstate` (`participation-service`), `recalculateWinners` and the prize-moving logic (`award-service`), the void marker / `isVoid`, the participant `status` column (every participant is active), and the admin actions.
- Also drop `event_participants.in_winner_pool`: only recalculation read it.
- Add the admin award action **«Аннулировать»**: reason required; status → `forfeited`, `forfeit_reason = "admin"`, stock returned; sends `event_award_forfeited`. The prize does not move to anyone.
- `forfeit_reason` values become `claim_expired | admin`.

### S4. Remove withdraw
- Route `/events/:slug/withdraw`, `withdraw()`, the web button and texts.

### S5. Remove the manual profile check
- `event_prizes.requires_manual_check`, `event_awards.manual_check_*`, the «Проверка профиля» action, the check marker and the «Подарено requires a passed check» rule.

### S6. Remove the bulk price check
- The `checkPrices` admin action and `refreshPrices`. The price is still checked when the user chooses a game.

### S7. Remove choosing a game during the event
- `event_participants.draft_choice`, `PUT /events/:slug/draft-choice`, `setDraftChoice`, carrying the draft into new awards, and the web UI for it. Games are chosen only during `claiming`.

### S8. One admin editor
- Merge «Настроить» and «Изменить после старта» into one «Настроить», with no confirm diff and no change reason.
- Before `starts_at` everything is editable. After it, the server enforces: `game_config` frozen (R10), prizes limited to the current post-start rules (raise the cap, add quantity, rename), a date that has passed cannot change, and a future date can move anywhere not before now (so `ends_at` = now stops the event). Keep the existing server-side checks; drop the second action, the diff screen and the reason field.

### S9. No cancel
- Covered by R5. To stop an event, move `ends_at` to now in «Настроить».

### S10. (Dropped: `top_list_size` stays as a column, see R12.)

### S11. One participant per Steam account, enforced by the DB
- Replace `social_key` (and `participants_per_social`) with `event_participants.steam_id TEXT NOT NULL` plus `@@unique([event_id, steam_id])`. The URL stays in `kind_data.steam.url`.
- Join and link change map the unique violation (P2002) to a Russian 409 «Этот профиль Steam уже участвует».

### S12. Drop the «Вопли считаются до» cutoff
- `min_shouts` counts all of the user's live shouts.

### What stays (do not cut)
- Server phase gate with the DB-clock re-check inside write transactions; 410 on a wrong phase.
- Idempotency keys, advisory locks and the `event_actions` ledger.
- Award statuses: pending_choice → chosen → delivered, plus rejected (re-pick) and forfeited.
- Steam price check at choice time.
- Both prize rules: milestone (threshold) and top place.
- The mechanic and prize-kind registries (tiny; the extension points).
- Award fixing at `ends_at` by `event-phase`; in-app notifications from «Администрация»; rate limiting.

## Data and fixtures
- Migration seed for `winter-sale-2026`: a draft with no dates, `frontend='winter-wheel'`, `game_config`, eligibility `{ registered_before, min_shouts }`, `top_list_size = 10`. No short_path, timezone, status, published_at, min_account_age_days, fulfil_ends_at, hidden_at, limits, settings or requires_manual_check.
- Update `api/tests/fixtures`, `workers/tests/event-db.ts`, and the local seeding script (`/tmp/claude-1000/s/644425628635/scratchpad/seed-event-players.mjs`): participants get `profiles/7656119…` URLs and `steam_id`, not socials.
- Delete the tests of removed features; do not leave them skipped.

## Verification
- `npm test --prefix api`, `--prefix web`, workers tests; `tsc`; eslint in api and web.
- New or changed tests:
  - Join requires a valid profiles/ URL; an id/ URL is refused with the hint; the same steamID64 is refused for a second user (DB constraint → 409).
  - Changing the link during active works; after `ends_at` it is refused.
  - The editor rejects `game_config` changes after the start.
  - Phase math: draft before `starts_at` and when it is null; no announced phase; no registration or fulfilment phase; hidden at `claim_ends_at`.
  - A save that sets `starts_at` on an incomplete event is rejected; one with `starts_at` null is accepted.
  - Eligibility: `created_at` just before / at / after `registered_before`.
  - At `claim_ends_at` live awards (including rejected) are forfeited once, with stock returned.
  - «Аннулировать» forfeits with a reason and returns stock.
  - Unknown frontend → error state, not the generic page; frontend-list drift test.
  - Notification with `payload.event_award_id` renders the event part; a missing award renders without it.
- Manual in local Docker: reset the DB, reseed, open `/winter-sale-2026`, join with a profiles/ link, spin; admin create and configure (it goes live at `starts_at`); end the event; queue «Подарено» / «Отклонить» / «Аннулировать».

## Open points (planned defaults; owner may override)
- The top-level `/<slug>` alias stays.
- Editing the Steam link during `active` is allowed.
