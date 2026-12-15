Feature number 014, short name `events-platform`. The git branch `014-events-platform` already exists and is checked out; do not create another branch, and pass `--number 14 --short-name events-platform` to the feature script (auto-numbering would wrongly pick 013, because that spec is not on main).

# Events platform («События»), with a points system as its first mechanic

## Goal

Vopley needs a reusable platform for time-boxed events where users take part and win prizes. This feature builds the platform core and exactly one mechanic on it, the **points system**: users take limited actions that earn points, and points turn into prizes. The points system is meant to be reused in many forms. A wheel of fortune is only its first front end; the same mechanic must later be able to sit behind other front ends (scratch cards, dice, daily check-ins and so on) without server changes. Other mechanics (quiz, bingo, bets, Secret Santa) must fit without changing the core, but none of them is built now; the spec only has to leave room for them.

The point of this feature is the event schema and logic as a platform. Visuals, theming and extra features can be added later.

## In scope (must have)

1. **Events.** Each event is one record: title, slug (its page is generated from the event's title and slug), mechanic type, rules, dates, eligibility, phases, prizes. The admin creates and edits events in the admin panel.
2. **Mechanic type.** Each event has one mechanic. Only `points` exists now. Each mechanic defines the shape of its own rules, and the server validates an event's rules against that shape when the event is saved. How an event looks is not part of the mechanic: the event carries a plain display hint (e.g. `wheel`) that only the frontend reads, and the server never branches on it.
3. **Rules per mechanic.** Rules live with the event. Once an event starts, its rules are read-only, so a running or finished event always keeps the rules it started with. Changing a mechanic later means adding optional fields with defaults; a new mechanic version is needed only when the same rules have to behave differently. Old events must keep working unchanged.
4. **Start and end dates.** Taking part is possible only between start and end. The end is a hard stop enforced by the server, including for a request that is already in flight at the boundary.
5. **Eligibility.** Generic, and settable per event. Start with:
   - registered before a date (or a minimum account age)
   - at least N non-deleted shouts, optionally counted only before a date
   - not banned
   - required profile links (e.g. a Steam profile)

   Eligibility is re-checked on every action, not only on joining. An ineligible user sees, in Russian, which condition they do not meet. More conditions get added later, one at a time.
6. **Phases.** A fixed, ordered list of phases, each with optional dates: no date means the phase is skipped. Proposed list (refine during clarify):
   - announced: visible but not yet open
   - registration: users can join but not act yet
   - active: actions allowed; the only required phase
   - claiming: winners choose or change what they get
   - fulfilment: admin delivers; rejected choices can be re-picked; anything undelivered at its end is forfeited
   - results: read-only page with final statuses
   - hidden: the event's section disappears completely

   The server validates that the dates it has are in order. The server's clock alone decides the phase, never the user's device. Each event has a timezone (Moscow for the first event) for anything counted in calendar days.
7. **Prizes, by kind.** Each prize has a kind. Each kind has its own settings and limits, and each event chooses which kinds it offers. Only one kind now: `steam_gift`, with quantity (empty means unlimited), price cap, currency, and an optional "requires a manual profile check before delivery" flag. Prizes can be tied to how they are won (see "Rules that map points to prizes").
8. **Participants.** One record per user per event, holding:
   - participation status (active, withdrew, disqualified), consistent with the site's soft-delete convention
   - personal progress, whatever the mechanic needs (for the points system: points)
   - limits and cooldowns (for the points system: actions per calendar day)
   - per-kind details recorded on joining (for `steam_gift`: the Steam profile link at that moment)
9. **Action log.** Every participant action is logged, append-only and never edited or deleted. The log is the source of truth for progress, cooldowns, disputes and future statistics. Progress shown to the user always equals what the log adds up to.
10. **Awards.** A table of what each user won, holding:
    - the event
    - the action that led to the award (empty when awarded at the end, e.g. for a milestone or for first place)
    - the prize
    - status
    - what the user chose (for `steam_gift`: a Steam store game)
    - the rejection reason, if any
    - claim deadline (the event's by default, extendable by the admin per award)

    No more than that.
11. **The server verifies everything.**
    - Double clicks, retries, multiple tabs and parallel requests can never produce a second action, a second award, or more awards than the stock allows.
    - Results are decided by the server with a secure random source and recorded before they are shown.
    - The user's device decides only visuals.
    - Prizes are delivered only by the admin, from the admin panel.
    - Event actions are rate-limited at least as strictly as creating a shout.
12. **Admin panel.** The admin can:
    - create and edit events, rules and prizes (rules lock at start)
    - see participants and the action log
    - work an award queue showing the choice, the price against the cap and the recorded profile, with these actions: deliver, reject with reason, record a manual-check note, extend the deadline, change a participant's recorded profile
    - disqualify a participant

    Every admin change is logged with who did it and when.
13. **Basic on-site notifications** to the user when an award is won or reaches the claim step, is rejected (with the reason), or is delivered. Keep these minimal. Notifications today require a sending user, so the spec must say who sends them.

## Rules that map points to prizes (shared by points mechanics)

These are part of the points system. Support exactly two ways now, because the first event needs both:

- **Milestones.** Reaching N points qualifies the user for a prize. A user gets only the highest milestone reached, never lower ones as well. Before the end, the qualifying milestone follows current points, so crossing a higher one upgrades the user's choice. At the end of the active phase it is fixed.
- **Top places.** At the end of the active phase, the top N by points get a prize that replaces their milestone prize. Ties go to whoever reached that total first. If a top-place winner is disqualified or fails the manual check, the admin can hand the prize to the next eligible user, and the former winner falls back to their milestone prize.

Leave room for other ways (an instant prize from one action, spending points, a raffle at the end), but do not build them.

## The points mechanic

Generic rules, independent of any front end:

- **Action allowance.** A participant gets N actions per period. The first period kind is a calendar day in the event's timezone, and N defaults to 1. Unused actions do not carry over. The limit holds under double clicks, tabs and parallel requests. The time of the next available action is shown.
- **Point source.** Each action earns points from a source set in the event's rules. The only source now is a **weighted random draw**: a list of outcomes, each with points, a weight, a Russian label and an optional "jackpot" marker. An outcome may give **0 points** (a «Мимо» / nothing outcome). Whether an event has one is that event's setting. A 0-point action still uses up the allowance and is logged like any other. Points can never be negative. Leave room for other sources (fixed points per action, points from answers or tasks), but do not build them.
- **Server decides and records first.** The server picks the result with a secure random source and records it before answering. Closing the tab mid-action cannot change or repeat it. On error the front end stops with a Russian message, and no unrecorded points are shown.
- **The client may see the outcomes and weights** so a front end can draw them (e.g. slice sizes), but it can never influence the result.
- **Points** are the sum of the user's logged actions. They never decrease and cannot be edited directly.
- **Progress** toward the milestones and the distance to the next one are part of the state the server returns to every front end.

## First event: the winter sale, drawn as a wheel

Product rules taken from the earlier winter wheel design. Keep only these. This event runs on the points mechanic; "wheel" is only its front end.

- **Front end.** The wheel's slice sizes match the outcome weights, so jackpots are visibly thin. The spin animation starts on press and settles on the server's result.
- **Outcomes.** One action per calendar day (Moscow). This event has no 0-point outcome. Default outcomes: +10 (29.1%), +20 (25%), +30 (18%), +50 (12%), +75 (8%), +100 (5%), +200 (2%), «Джекпот» +500 (0.7%), «Суперджекпот» +1000 (0.2%).
- **Milestones.** A progress bar shows the milestones and the distance to the next one:
  - 300 → Steam game up to 5 €
  - 500 → up to 15 €
  - 1100 → up to 30 €, with a manual profile check

  First place gets a game up to 100 €, with a manual profile check. There is no stock limit and no overall budget cap.
- A user who has reached a milestone names one Steam store game, given as a link to a Steam store game page. Anything else is rejected in Russian. The user can change it until the claiming phase ends. Prices mean the EUR store price at gifting time, sale discounts included. Value left under the cap does not carry over. The price check identifies the game by its store ID and never fetches the address the user typed.
- Award lifecycle: chosen → delivered, or rejected with a reason → re-picked → chosen again. Anything undelivered when fulfilment ends is forfeited. Delivered and forfeited are final. A banned user's award is void while the ban lasts; this is derived from the ban, not stored, and an unban restores it.
- **Steam protection:**
  - The Steam profile link is recorded when the user first joins, and gifts go only to that profile.
  - A later change on the user's profile does not change the gift target. Only the admin can change it.
  - One Steam profile can hold at most one participant per event. Make this a per-event limit, default 1.
- Users' network addresses are never stored.
- Users without a PC can contact the administration; this is handled case by case and needs no feature.
- The event is invisible to logged-out visitors: no header entry, the page requires login, and every action refuses guests.
- The page names the official gifting Steam profile and states «мы никогда не просим пароль или оплату».
- All text is Russian with correct plurals: очко/очка/очков, попытка/попытки/попыток.

## Out of scope (room left, not built)

- Point sources other than the weighted random draw.
- Other mechanics: quiz, bingo, bets, Secret Santa (pairs or pool), and gift or key exchange tables. Only make sure the mechanic and prize-kind structure can take them.
- Other ways to earn prizes: instant, shop, raffle.
- Themes and visual configuration as event settings, and front ends other than the wheel. The wheel front end is designed by hand for now.
- Leaderboard page, live win tickers, jackpot toasts. The ranking itself is in scope, because top places need it.
- Admin email alerts and digests, multi-account timing flags, a workflow for users to request a Steam-link change.
- A user's participation history page.
- Prize kinds other than `steam_gift`.

## Constraints from the project constitution

- Session auth only.
- Russian UI.
- Soft-delete everywhere: no event, participant, action or award row is ever hard-deleted; banned users are kept, not removed.
- Prisma for database access.
- Zod for input validation.
- Notifications keep their existing 14-day retention.
- Award status must stay visible on the event page after the notification is gone.

## Technical requirements

Everything above is the product part. This section is the "how". It comes from `events.md` at the repo root, cut down to hardø's must-have list: no Santa, no gift or key tables, no key encryption, no themes, no shop or raffle modes, no leaderboard caching. Where `events.md` disagrees with this section, this section wins.

Put this section in the spec as **Technical constraints**, so that `/speckit-plan` carries it into `data-model.md`, `contracts/` and `research.md` and does not re-derive it. Names are proposals; the plan may rename them, but not change their meaning.

### Schema (Prisma, one migration)

Mechanic rules, eligibility, per-user state and per-kind details are **`jsonb`**. Each one is validated by a Zod schema on every write, chosen by the mechanic or by the prize kind. Everything the server filters, sorts, locks or joins on is a real column, never a key inside `jsonb`.

**`events`**
- `id` uuid PK, `slug` unique, `title`, `description`
- `mechanic` text (`points`), `mechanic_version` int, default 1. Bump the version only when the same rules must behave differently; otherwise add optional rule fields with defaults.
- `display_hint` text (`wheel`): read only by the frontend; the server never branches on it
- `status`: `draft` · `published` · `cancelled`. The dates drive everything else. Cancelled is the soft delete; events are never removed.
- `timezone` text (`Europe/Moscow`)
- Phase dates, all `timestamptz`, all nullable except `starts_at` and `ends_at`: `visible_from`, `registration_starts_at`, `starts_at`, `ends_at` (the hard stop for actions), `claim_ends_at`, `fulfil_ends_at`, `hidden_at`. A null date skips its phase. On save, the dates that are present must be in this order.
- `config` **jsonb**: the mechanic's rules (see below). Read-only once `now ≥ starts_at`.
- `eligibility` **jsonb**: `{ registered_before?, min_account_age_days?, min_shouts?, shouts_before?, required_socials?: ["steam"] }`. Every key is optional, and a missing key means no condition. Not banned is always required and is not a setting.
- `limits` **jsonb**: per-event limits with defaults, e.g. `{ max_awards_per_user: 1, participants_per_social: { steam: 1 } }`
- Markers for each end-of-phase step, each set exactly once and also guarding against a second run: `awards_fixed_at` (milestones fixed and top places picked when the active phase ends), `forfeited_at` (when fulfilment ends)
- `created_at`, `updated_at`

**`event_prizes`**
- `id`, `event_id` FK, `kind` text (`steam_gift`), `title` (Russian label)
- `quantity` int, nullable: null means unlimited. `remaining` int, nullable.
- `price_cap_minor` int, `currency` text (`EUR`)
- `requires_manual_check` bool
- `award_rule` **jsonb**: how the prize is won, `{ type: "milestone", threshold: 300 }` or `{ type: "top", rank: 1 }`. Validated against the event's mechanic.
- `meta` **jsonb**: the kind's own settings, validated by the kind's Zod schema. Empty for `steam_gift` today.
- Rules are frozen with the event: no edits once `now ≥ starts_at`.

**`event_participants`**
- `id`, `event_id`, `user_id` (FK `onDelete: Restrict`, so history never vanishes with a user), unique `(event_id, user_id)`
- `is_deleted` int: 0 active · 1 withdrew · 2 disqualified, matching the site convention
- `points` int: a cache of the action log's sum, updated in the same transaction as each action, never written anywhere else. Index `(event_id, points DESC)` for ranking.
- `state` **jsonb**: per-mechanic progress beyond points; empty for the points mechanic today
- `kind_data` **jsonb**: per-prize-kind details recorded on joining, e.g. `{ steam: { url, key } }`. `key` is the steamID64, or a normalized profile path when it cannot be resolved.
- `social_key` text, nullable, indexed `(event_id, social_key)`: the Steam key copied out as a column, so the one-Steam-per-event limit can be checked without searching `jsonb`
- `last_action_at`, `joined_at`

**`event_actions`** (append-only: no update or delete path exists)
- `id`, `event_id`, `user_id`, `kind` text (`play` today)
- `idempotency_key` text, unique `(event_id, user_id, idempotency_key)`, so a retried request returns the first result
- `period_key` text: the calendar day in the event timezone (`2026-12-17`), computed by the server. Index `(event_id, user_id, period_key)` for the allowance count.
- `points_delta` int, ≥ 0 (0 for a nothing outcome)
- `input` **jsonb**, `result` **jsonb** (e.g. `{ outcome_index, label, is_jackpot }`)
- `created_at`, which is also the tie-break time for ranking

**`event_awards`**
- `id`, `event_id`, `user_id`, `prize_id` FK, `action_id` nullable FK (empty for milestone and top-place awards)
- `status`: `pending_choice` · `chosen` · `rejected` · `delivered` · `forfeited`. Final: delivered, forfeited. "Void" (owner banned) is derived from the ban, never stored.
- `choice` **jsonb**, validated by the prize kind: for `steam_gift`, `{ app_id, app_url, app_name?, price_minor?, price_currency?, price_checked_at? }`
- `target` **jsonb**: where the prize goes, copied from `participant.kind_data` when the award is fixed. Changed only by the admin.
- `reason` text, nullable (rejection reason, shown to the user)
- `manual_check_note`, `manual_check_at`
- `claim_deadline` `timestamptz`: copied from the event, can be extended by the admin per award
- `delivered_at`, `created_at`, `updated_at`
- Index `(event_id, status)` for the admin queue

**`event_audit_log`** (append-only): `event_id`, `actor` (admin login, or `system:<job>`), `action`, `target_type`, `target_id`, `details` **jsonb** (before and after values), `created_at`. Holds every admin change and every award status change.

**Example `config` for the points mechanic:**

```jsonc
{
  "allowance": { "per_period": 1, "period": "calendar_day" },
  "source": {
    "type": "weighted_draw",
    "outcomes": [
      { "label": "+10", "points": 10, "weight": 291 },
      // { "label": "Мимо", "points": 0, "weight": 300 } is allowed; the first event leaves it out
      { "label": "Джекпот", "points": 500, "weight": 7, "jackpot": true }
      // … weights are positive integers, so the odds are exact
    ]
  }
}
```

### Mechanics and prize kinds as modules

- `api/src/events/mechanics/<name>.js`, registered in a plain map, in the same pattern as `searchHandlers` in `routes/search.js`. No class hierarchy and no rule engine. Shape: `{ configSchema, publicView(event, participant), act(ctx, event, participant, input) → { pointsDelta, result }, fixAwards?(ctx, event) }`. Mechanic code never opens transactions, sends SSE or makes HTTP calls.
- `api/src/events/prize-kinds/<kind>.js`, registered the same way. Shape: `{ metaSchema, joinDataSchema, choiceSchema, validateChoice(choice, prize) }`.
- `steam_gift`:
  - Accept only a Steam store game URL and parse the app ID out of it.
  - Price checks look up the app ID through the existing Steam proxy logic, extracted into `helpers/steam.js`, and never fetch the address the user typed.
  - The price is a snapshot; the admin makes the final check.

### Time gate and hard stop

- One function, `getPhase(event, now)`, is the only place that decides the phase.
- Middleware `requireEventPhase(...)` wraps every event route. A wrong phase returns `410 Gone` with `{ error: "<Russian>", phase }`.
- The phase is checked again **inside the write transaction against the database clock** (`SELECT now()`), so a request that passes the middleware just before the end cannot commit after it.
- Every response carries `server_now`. The client uses it only for visuals.
- Calendar-day keys are computed by the server in the event's timezone.

### Concurrency and correctness

- One transaction per action:
  1. check the phase again
  2. lock the participant row (`SELECT … FOR UPDATE`)
  3. look up the idempotency key and, on a hit, return the stored result
  4. count the period's actions against the allowance
  5. call `mechanic.act`
  6. insert the action
  7. update the `points` cache and `last_action_at`
  8. commit
- **Randomness:** results use `crypto.randomInt` over the integer weights.
- **Stock:** limited stock is decremented atomically (`updateMany … where remaining > 0`), so stock can never go negative.
- **Per-event limits:** `limits` (awards per user, participants per Steam account) are checked under the same locks, not with unique indexes, so a later event can change them.
- **Single writer per table**, as with `helpers/attachments.js` for `ShoutMedia`:
  - the participation service is the only writer of `event_participants` and `event_actions`
  - the award service is the only writer of `event_awards` and `event_prizes.remaining`
  - one helper owns every award status change and refuses any transition not listed
- **Redis never holds anything that decides a prize.** Points, awards and stock live in Postgres. Redis is used only indirectly, through BullMQ. Event config is cached in the API process: a `Map` with a 30 s TTL, cleared on admin save.

### Background jobs (workers, BullMQ)

- `workers/src/jobs/event-phase.ts`, registered in `queues.ts`, `scheduler.ts` and `index.ts`.
  - When `ends_at` passes, it fixes awards: the highest milestone per eligible participant, then the top places, then the `pending_choice` reminders.
  - When `fulfil_ends_at` passes, it forfeits everything undelivered.
  - Each step checks and sets its marker, so running it twice gives the same result.
  - A periodic sweep catches a run missed because of a worker restart.
- The phase gate must never depend on the jobs having run.
- Workers are TS and the API is JS, in separate packages, so they share only the database contract, not modules.

### HTTP surface (`/api/v1`, session auth, Zod schemas in `helpers/validation.js`)

```
GET  /events/active                → visible events [{slug, title, mechanic, display_hint, phase, dates}] + server_now
GET  /events/:slug                 → publicView + my participant state + eligibility reasons + my awards
POST /events/:slug/join            (gate: registration | active)
POST /events/:slug/act   {idempotency_key, input}               (gate: active)
POST /events/:slug/awards/:id/choice {…kind choice}             (gate: active | claiming; or fulfilment after a rejection)
```

Every route refuses guests. Rate limits are at least as strict as shout creation.

### Notifications and admin

- New notification types: `event_award_pending`, `event_award_rejected`, `event_award_delivered`. They are sent by a system account (a real user row that cannot log in), because `notifications.actor_id` stays NOT NULL. Every user list and user search must exclude that account.
- AdminJS resources:
  - Event, Prize and Participant, read-only once the event has started
  - Action, read-only always
  - Award, with actions: deliver (refused when the owner is banned, and when a required manual check is missing), reject with reason, manual check note, extend deadline, change target
  - Audit log, read-only
- Any uncaught error in `admin.js` exits the process in production, so every admin action needs a test.

### Frontend (structure only; visuals come later)

- One `EventsProvider` fetches `/events/active` and computes the clock offset from `server_now`. It must sit under `SSEProvider` if it consumes SSE.
- An event page at `/events/:slug`. The front end component is chosen by `display_hint` and lazy-loaded.
- Any `410` from an event route refetches `/events/active` and switches the page to the new phase.
- **No optimistic UI for points or prizes.** This is a deliberate exception to the constitution's optimistic-UI rule: animate while waiting, then settle on the server's result.

### Verification

Required tests:
- `getPhase` at every boundary, ±1 ms, including skipped phases
- date-order validation on save
- an action after `ends_at` returns `410`
- a 0-point outcome logs an action, uses up the allowance and leaves points unchanged
- a rule with negative points is refused on save
- the same `idempotency_key` sent twice gives one action row
- parallel actions never exceed the allowance
- stock of 1 under parallel awards gives exactly one award
- every award transition that is not allowed is refused
- delivery is refused for a banned owner and when a required manual check is missing
- a second participant with the same Steam key is refused
- each job step run twice gives the same result
- every AdminJS action has a test

## Open questions for /speckit-clarify

- Exact phase list and names. In particular, is "registration" a separate phase, or a join window that overlaps "active"?
- Where the first event's re-pick cutoff lives. It ended 3 h before fulfilment ended. Is it an award setting, or a phase of its own?
- Is the first event seeded by a migration or created by the admin, and on which dates?
- Is the display hint a field on the event, or does the frontend pick the front end some other way?
- Who sends system notifications (notifications currently require a sending user)?
