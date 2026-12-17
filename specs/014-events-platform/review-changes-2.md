# 014 review changes, part 2: implementation prompt

> **Folded into the spec on 2026-12-16.** [spec.md](./spec.md), [data-model.md](./data-model.md) and [contracts/](./contracts/) now describe the end state; this file is the record of how the decisions were reached.

Source: second engineer review of PR #182 and the owner's answers (2026-12-15/16). Builds on [review-changes.md](./review-changes.md), which is implemented. Context unchanged: a small blog, one admin, rare events.

Implement on branch `014-events-platform`. Two blocks: **A** answers the engineer's review (Q0–Q6); **B** is our own fixes found while tracing dependencies and reading the whole feature (F1–F9). Delivered as one commit on top of the PR's existing commit; the existing commit is left as it is (no squash, no force-push).

## Direction (zoom-out, 2026-12-16)

**Goal:** ship the points wheel as the MVP, on a structure where the next kind of event is new code beside it, not a rework of it. Both reviewers agree on the split: points is mechanic no. 1, and later mechanics bring their own logic.

**What a full read of the code shows:** the boundary is in the wrong place. The code has the registries of a platform (mechanics, prize kinds, front ends, form descriptors), mostly with one entry each, while the points model leaks through every "generic" layer:
- `participation-service.act` writes points to participants;
- `event-service` ranks by points (`getTopList`, `getPlace`, `computeMe`);
- the worker ranks by points and assigns milestones;
- the page DTO and web types carry points, milestones and the top list;
- the "generic" web page is a points page («Сделать ход», progress, top list).

The mechanic interface (`configSchema`, `act`, `publicView`) is too thin to own any of that.

**The split:**
- **The shell** (generic, the same for every event): slug, dates and phases, eligibility, joining with a Steam profile, awards and their delivery (choice, queue), notifications, the page frame, front-end selection. In short: "an event whose rewards are Steam games gifted by the admin".
- **A mechanic** (`api/src/events/mechanics/<name>/`, `web/events/mechanics/<name>/`, tables `event_<name>_*`): how a participant earns a reward. It owns its config (rewards included), its tables and player endpoints, its part of the page state, its default page, its admin form and read-only resources, and the computation of awards at the end.
- **A front end** is a skin for one mechanic (`winter-wheel` → `points`).

**What we don't design for yet:** a mechanic that does not fit the shell. Secret Santa's gifts go user to user, not from the admin, so it will be its own feature reusing pieces (slug routing, eligibility, phase gate, notifications), not a plug-in here.

**Why now:** the migration has never been applied outside local DBs, so this is the cheapest moment to move the boundary.

## Ground rules

Same as part 1: edit the migration `20261213163236_add_events_platform` in place and reset the local dev and test DBs; keep CRLF files CRLF; Russian UI; Zod for input; Prisma for DB access; docs only through `/docs`; every rule lands in both api and the workers' TS copies; removing a thing removes its code, columns, admin parts, translations, tests and docs.

## Target shape

- **Tables:** `events`, `event_participants`, `event_awards`, `event_points_scores`, `event_points_spins`. Gone: `event_prizes`, `event_actions`.
- **`events`:** `id, slug, title, description, mechanic (enum), frontend, starts_at, ends_at, claim_ends_at, game_config, eligibility, gifting_profile_url, awards_fixed_at, created_at, updated_at`.
- **`event_participants`:** `id, event_id, user_id, steam_id, joined_at`; unique `(event_id, user_id)` and `(event_id, steam_id)`.
- **`event_awards`:** `id, event_id, user_id, reward jsonb, status (enum), choice jsonb, reason, delivered_at, created_at, updated_at`; `(event_id, user_id)` unique (one award per participant) and references `event_participants (event_id, user_id)`.
- **`event_points_scores`:** `id, event_id, user_id (unique; FK → event_participants), points, reached_points_at` (a single-column `id` because the AdminJS Prisma adapter cannot address a composite key); index `(event_id, points DESC, reached_points_at)`.
- **`event_points_spins`:** `id, event_id, user_id, idempotency_key, period_key, outcome_index, points, created_at`; `(event_id, user_id)` references `event_participants`; unique `(event_id, user_id, idempotency_key)`, index `(event_id, user_id, period_key)`.
- **Phases:** draft → active → claiming (until `claim_ends_at`, «Выбрать игру до») → delivering (read-only, while any award is open) → hidden. No job changes an award after it is created.

---

## Block A. Answers to the engineer's review

### Q0. The shell–mechanic interface
A mechanic module exports:
- `configSchema`: its whole `game_config`, including `rewards`. Every reward extends the shell's `rewardBaseSchema` (`title`, `cap_minor`); the rest of the entry is the mechanic's own criterion (`min_points` / `top_rank` for points).
- `adminForm` (the descriptor the editor draws) and `adminResources` (read-only AdminJS resources over its tables).
- `onJoin(tx, { event, participant, dbNow })`: creates its per-participant rows in the join transaction.
- `router`: its player endpoints, mounted under `/events/:slug/`. They run inside the shell's `withPlayTx`, which keeps the shell's invariants in one place: evfix shared → evp → DB clock → idempotent replay first (the mechanic provides the lookup) → phase `active` → participant and eligibility. Points mounts `POST /act` there.
- `pageState(event, participant, viewer)` → the `game` part of the page DTO; `publicView(event)` → the part for everyone.
- `computeAwards(tx, event)` → `[{ user_id, reward }]`, called by the worker at `ends_at`. The workers keep a TS copy of the points version, pinned to the API one by `contracts/points-awards-cases.json`.

Shell changes:
- **Page DTO:** `{ event, eligibility, me: { steam_url } | null, awards, game, gifting_profile_url, server_now }`. Points, place, next milestone, plays left, next play time and the top list move into `game`. Web types become a union over `event.mechanic`.
- **Web:** `web/events/mechanics/points/` holds the default points page (today's `GenericEventPage`) and the points sections (progress, top list, action status). `sections.tsx` keeps only shell sections (header, eligibility, Steam profile, awards, safety note). `frontend: null` → the mechanic's default page.
- **Front ends:** `FRONTENDS` becomes `{ "winter-wheel": "points" }`. The admin save refuses a front end of another mechanic; the web registry and the drift test check the mapping too.
- **Event columns:** `top_list_size` moves into the points `game_config`, as the one key that stays editable after the start. `gifting_profile_url` and `eligibility` stay on `events`.

### Q1. Rewards in `game_config`; drop `event_prizes`
- Remove the `event_prizes` table, `EventPrize`, the «Призы» admin resource, stock (`quantity`/`remaining`, `takeStock`, the fallback to a lower milestone, "every forfeit returns its stock unit"), `retired_at`, `meta` and the prize-kind registry.
- The points `configSchema` gains `rewards`, a non-empty list where every entry is **exactly one** of `{ min_points, title, cap_minor }` or `{ top_rank, title, cap_minor }` (a strict Zod union). `min_points` unique; `top_rank` unique and 1..n without gaps.
  ```json
  {
    "allowance": { "per_period": 1, "period": "calendar_day" },
    "source": { "type": "weighted_draw", "outcomes": [ … ] },
    "rewards": [
      { "min_points": 300,  "title": "Игра до 5 €",  "cap_minor": 500 },
      { "min_points": 500,  "title": "Игра до 15 €", "cap_minor": 1500 },
      { "min_points": 1100, "title": "Игра до 30 €", "cap_minor": 3000 },
      { "top_rank": 1, "title": "Абсолютный победитель: игра до 100 €", "cap_minor": 10000 }
    ],
    "top_list_size": 10
  }
  ```
- The currency is a constant (`EUR`). `prize-kinds/steam-gift.js` goes: with no kinds and no price check it only wrapped the link parser and money formatting, which move into `events/rewards.js` (next to `rewardBaseSchema`).
- Rewards are frozen after the start with the rest of `game_config`; the after-start prize rules (raise the cap, add stock, rename) go.
- The editor's «Призы» section becomes «Награды» inside the rules section, read-only after the start.
- Award fixing (`computeAwards`): sort the non-banned participants (F7), give the `top_rank` rewards by place, then every other participant the highest `min_points` reward reached. One award each. No stock, so no fallback.

### Q2. `event_awards`: a snapshot instead of foreign keys
- Drop `prize_id` (index and relation), `action_id` (never set) and `target` (the gift goes to the participant's `steam_id`).
- Add a composite FK `(event_id, user_id)` → `event_participants (event_id, user_id)`, so the queue and «Сменить профиль Steam» read the Steam profile through the participant.
- Add `reward jsonb`: the reward entry copied from `game_config` at fixing.
- `status` becomes a Postgres enum `event_award_status`. `forfeit_reason` is dropped (Q5: only the admin forfeits, and `reason` holds why).

### Q3. `event_participants`: generic only
- Drop `state` (never written), `kind_data` (the link is derived from `steam_id`), `last_action_at`, `points`, `reached_points_at` (to Q4) and the points index.
- `steam_id` stays: it is where a gift goes, which is not mechanic-specific.

### Q4. The points mechanic owns its data
- `event_points_scores (event_id, user_id PK → event_participants (event_id, user_id), points INT NOT NULL DEFAULT 0, reached_points_at)`, created in the join transaction by `onJoin`, so every participant of a points event has exactly one row. Index `(event_id, points DESC, reached_points_at)` serves the per-event top list and place.
- Both points tables are keyed to the participant the same way awards are (composite FK on `(event_id, user_id)`), so a score or a spin cannot exist without a participant.
- `event_points_spins` replaces `event_actions`, without `kind`, `input` or `result`: it stores `outcome_index` and `points`; label and jackpot come from the frozen `game_config`.
- Idempotency, the per-day allowance, the evfix/evp locks and the DB-clock gate stay, scoped to these tables.
- `events.mechanic` becomes a Postgres enum `event_mechanic` (`points`).

### Q5. No automatic forfeits; one date after the end
Today `event-phase` forfeits every live award at `claim_ends_at`, including chosen awards the admin has not gifted yet. Replace it with no automatic forfeits at all:
- **One date after the end stays: `claim_ends_at`**, relabelled «Выбрать игру до» (today «Получить приз до» in `gate.js` messages and the `admin-event-resources.js` labels). Until it, users choose, change and re-pick. Nothing happens to any award at it.
- **The worker only fixes awards.** The forfeit step (`forfeitUnclaimed`), its marker `unclaimed_forfeited_at`, the `claim_expired` reason and `forfeit_reason` are removed.
- **After `claim_ends_at` the admin closes what is left by hand:** gift chosen awards, annul the rest («Аннулировать», reason required). The queue keeps showing every non-final award.
- **After `claim_ends_at` the page stays visible, read-only, until every award is final.** New phase `delivering` («Выдача призов»): after `claim_ends_at` the phase is `delivering` while awards are not fixed yet or the event has any open award (`pending_choice`, `chosen`, `rejected`), else `hidden`. Participants see their award's status (chosen, delivered, annulled with the reason) but cannot choose; the page says «Выбор игры закрыт». An event with no awards, or whose awards are all final, is hidden.
  - `getPhase(event, now)` stays the one place: `event-service` loads the event with `open_awards` (a count over `(event_id, status)`) in the same 30-second cache, and `award-service` clears that cache on every status change, so the page hides within seconds of the last «Подарено»/«Аннулировать».
  - Writes are unaffected: join and play need `active`, choosing needs `claiming`; both are decided by dates on the DB clock as today. The count only decides visibility.
  - Web: `EventPhase` gains `delivering`, `PHASE_LABEL` «Выдача призов», no countdown, the choice form hidden.
- **User side:** choosing, changing and re-picking only while `claiming` (`canChoose` unchanged).
- **Admin side:** see F1 for which action works when.
- **Where:** `award-transitions.js` (`claim_expired`), `award-service.js`, `event-service.js` (award DTO `forfeit_reason`), `admin-event-resources.js` (labels for `forfeit_reason`, `unclaimed_forfeited_at`), `web/types.ts`, `workers/src/jobs/event-phase.ts`; tests `event-award-transitions.test.js`, `events-admin.test.js`, `workers/tests/event-phase.test.ts`, fixtures.

### Q6. No automatic price check; the admin checks by hand
The price can change between the choice and the gift, and an automatic check adds failure modes (Steam down, "price not checked" states). Remove it entirely; the admin checks on Steam and uses «Отклонить» when a game is over the cap. An automatic check can come back later as its own feature.
- **Choice**: the store link is only parsed (`steam-store-url.js` → `app_id`, canonical URL); nothing is fetched. `choice` becomes `{ app_id, app_url }`.
- **«Подарено»**: requires `chosen` only.
- **Queue**: the reward's cap and the game link, with the hint «Проверьте цену в Steam перед «Подарено»; если игра дороже лимита — «Отклонить»». No price column, no markers.
- **Game name**: it came from the same lookup, so it goes. The queue (`admin-event-actions.js`) and the page (`web/events/sections.tsx`, the choice line) show the store link; `notify.js` drops `game_name` and `NotificationDropdown.tsx` its «Игра: …» text.
- **Remove**: `lookupPrice`, `helpers/steam.js` (extracted for this feature only; `routes/index.js` goes back to its inline proxy fetch as on `main`), the price tests (`steam-price.test.js`), the price and name fields in `web/types.ts`, and their cases in `events-choice`, `events-admin`, `events-notifications` and `NotificationDropdown` tests. `steam-store-url.js` and its tests stay.

---

## Block B. Our own fixes (dependency review and full read)

Each fix: what is wrong once block A lands (or already today), what to do and where, how it is tested.

### F1. Admin award actions are locked to the claiming phase
- **Problem:** `award-service.adminAwardTx` requires phase `claiming` for every admin action. With Q5, chosen awards outlive `claim_ends_at`, so the admin could not gift them.
- **Fix:** `adminAwardTx` drops `requirePhase` and requires `event.awards_fixed_at`. Per action:
  - «Подарено», «Аннулировать», «Сменить профиль Steam»: any time after fixing, in `claiming` and `delivering`.
  - «Отклонить»: only while `claiming` (DB clock inside the transaction); afterwards refused with «Событие закрыто — пользователь уже не сможет выбрать другую игру. Подарите или аннулируйте приз».
- **Tests:** deliver, annul and change Steam on a chosen award after `claim_ends_at`; reject refused after it.

### F2. Notifications link to a hidden event
- **Problem:** once every award is final the event is hidden, so the `/<slug>` link in its older notifications opens «Не найдено».
- **Fix:** `eventNotificationPart` returns `path: null` when `getPhase` is `hidden`; `web/types.ts` types `path` as `string | null`; `NotificationDropdown` renders such an item without a link. While the event is `delivering` the links still work.
- **Tests:** API DTO with `path: null` for a hidden event and a link while `delivering`; web dropdown renders the null case as plain text.

### F3. Code still built around prizes (Q1, Q2)
- **Problem:** many call sites read `event.prizes` or `award.prize`.
- **Fix:**
  - `event-service`: `getEventBySlug` stops including prizes; `publicView` and `nextMilestone` read `game_config.rewards`; the DTO keeps `view.milestones` / `view.top_prizes` with `currency` from the constant.
  - Award DTO and notifications: `prize_title`, `cap_minor` from `award.reward`; `AWARD_INCLUDE` loses `prize`, gains `participant`.
  - `configureEvent`: remove `planPrizeWrites`, `usedUnits`, `prizeForm`, `PRIZE_FORM`, `kinds`; rewards validated inside the `game_config` parse.
  - `validateReadiness`: `rewards` non-empty (through `configSchema`) and `gifting_profile_url` always.
  - Queue: sort and label by `reward.cap_minor` / `reward.title`; the Steam link from the participant.
  - `helpers/validation.js`: remove `prizeFormSchema` and the award-rule schemas.
  - CLAUDE.md: remove the "every forfeit returns its stock unit" rule (through `/docs`).
- **Tests:** existing award, queue and notification tests rewritten on rewards; no test refers to prizes.

### F4. Code still writing points to participants (Q3, Q4)
- **Problem:** `act`, the top list, the place and the admin read and write `participant.points`.
- **Fix:**
  - The points mechanic's service writes the spin and the score; `last_action_at` and `kind_data` writes go.
  - `getTopList` and the place query `event_points_scores` joined to participants; plays left count `event_points_spins`.
  - `steam_url` in the DTO is built from `steam_id`; both Steam link changes update only `steam_id`.
  - Admin: «Участники» without points; «Ходы» read-only over spins; new read-only «Очки» over scores (participant, points, reached at; sortable by points, no place column); `participantActions` («Ходы →») links to the spins filtered by user; translations follow.
  - The mechanic select comes from the enum; `mechanicOptions` and `EventMechanicField` go.
  - Quickstart scenario 7 and the local `audit.cjs` read `event_points_spins`.
- **Tests:** play, concurrency, top list and place tests on the new tables; joining creates the score row.

### F5. Admin dates use two time zones
- **Problem:** «Настроить» stores datetimes as UTC (`fromLocalInput` appends `Z`); the AdminJS event form uses the browser's time zone. «Зарегистрирован до» typed as 12:00 is saved as 15:00 Moscow.
- **Fix:** one Moscow datetime field, `api/src/admin-date-msk.jsx`, used for the event dates in the AdminJS form and for every datetime in the editor. It shows and parses Moscow time (`EVENT_TIMEZONE`, via `Intl`) and labels the field «(МСК)». The server stores UTC.
- **Tests:** unit tests for the conversion (12:00 МСК ↔ 09:00Z); an admin save of «Зарегистрирован до» stores the right instant.

### F6. Front end not tied to a mechanic
- **Problem:** `frontend` accepts any name in `FRONTENDS`, whatever the event's mechanic.
- **Fix:** `FRONTENDS = { "winter-wheel": "points" }`; `eventFrontendSchema` checks the name and that its mechanic is the event's; the admin select lists only the event's mechanic's front ends; the web registry entries name their mechanic; the drift test compares names and mechanics.
- **Tests:** a save with a front end of another mechanic is refused; the drift test.

### F7. The shown place can differ from the awarded place
- **Problem:** the top list and place exclude only banned users; award fixing re-runs full eligibility, so someone who dropped below `min_shouts` after their last play shows a place but gets no award, and everyone below moves up.
- **Fix:** eligibility is an entry condition (join, every play and choice); at fixing only bans are excluded. `computeAwards` uses the same ranking as the top list. Delete `workers/src/helpers/event-eligibility.ts` and `workers/tests/event-eligibility.test.ts`; `contracts/eligibility-cases.json` is then used by the API only (update its description).
- **Tests:** a participant who deleted shouts after their last play still gets their award; the award order equals the top list order.

### F8. Unused generality
- **Problem:** code that nothing uses.
- **Fix:** remove the mechanic `stateSchema`; the `ctx`, `participant` and `input` parameters of `act`; `input` in `actBodySchema` and in `useEvent.act`; `mechanicOptions`; `EventMechanicField`; the prize-kind registry (with Q1).
- **Tests:** none new; the suites stay green.

### F9. The award DTO's `is_top_place`
- **Problem:** a points concept in the shell's award DTO, and nothing in the web reads it (only `web/types.ts` declares it).
- **Fix:** drop it from `event-service.js` and `web/types.ts`. The award DTO carries `reward` with its criterion; the shell UI shows only `title` and `cap_minor`.
- **Tests:** none new.

---

## Data and fixtures
- Migration seed for `winter-sale-2026`: `game_config` with `rewards` (the four current prizes) and `top_list_size`, mechanic `points`, no prize rows.
- API fixtures: `createEvent` with rewards; `createParticipant` creates the score row (optionally with points); `createAward` takes a reward entry; no `createPrize`. `tests/helpers.js` TABLES: drop `eventPrize`/`eventAction`, add `eventPointsScore`/`eventPointsSpin` in FK order.
- Workers: `npx prisma generate` after the schema change; `event-db.ts` mirrors the fixtures.
- The local seeding script writes scores and spins.
- Delete tests of removed things: stock, fallback, prize retirement, after-start prize edits, the forfeit step, price lookups.

## Verification
- API, web and workers test suites; `tsc`; eslint; `prisma migrate diff` from migrations to schema shows no difference.
- New or changed tests are listed per item above, plus:
  - `rewards` refuses an entry with both or neither criterion, duplicates and rank gaps.
  - Fixing: top place by rank, milestones by points, one award each, the reward copied; the worker never changes an award after creating it.
  - After `claim_ends_at` nothing changes by itself: awards keep their status; the page is read-only «Выдача призов» while any award is open, «Не найдено» once all are final or if there were none.
  - Choosing saves `{ app_id, app_url }` with no network call; a non-store link is refused.
  - Spins: replay rebuilds label and jackpot from `outcome_index`.
- Manual in local Docker: reset, reseed, play, end the event, choose, reject and re-pick, deliver; let `claim_ends_at` pass with one unchosen and one chosen award; the page is read-only; gift the chosen one and annul the other from the queue; the page is then «Не найдено».

## Open points (planned defaults; owner may override)
- Rewards are frozen after the start with `game_config` (no raising a cap mid-event).
- Awards left after `claim_ends_at` are closed by the admin by hand; nothing forfeits them. The page stays read-only until the last one is final, however long that takes.
- Currency `EUR` is a constant, not per event.
