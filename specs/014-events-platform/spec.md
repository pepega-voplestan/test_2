# Feature Specification: Events platform («События») with a points system

**Feature Branch**: `014-events-platform`

**Created**: 2026-12-13 · **Revised**: 2026-12-15 (review of PR #182 and scope cut, see [review-changes.md](./review-changes.md))

**Status**: Draft

**Input**: User description, kept verbatim in [input.md](./input.md): "Events platform («События»), with a points system as its first mechanic". The clarifications are recorded in [Clarifications](#clarifications).

## Overview

Vopley needs a reusable platform for time-boxed events where users take part and win prizes. This feature builds:

- the platform core: events, phases, eligibility, participants, an action log, prizes by kind, and awards
- exactly one mechanic on it: the **points system**. Users take a limited number of actions that earn points, and points turn into prizes.

The points system is meant to be reused in many forms. A wheel of fortune is only its first front end. The same mechanic must later be able to sit behind other front ends (scratch cards, dice, daily check-ins) without server changes. Other mechanics (quiz, bingo, bets, Secret Santa) must fit later without changing the core; none of them is built now.

Context for the scope: a small blog, one admin, rare events. The feature keeps what protects prizes and data or would be expensive to add later; everything else is out of scope and comes back as a separate feature when needed.

## Clarifications

### Session 2026-12-13

- Q: How does a user become a participant? → A: ~~A per-event setting.~~ *Superseded 2026-12-15: always explicitly, by submitting a Steam profile link.*
- Q: Can several events be visible or running at once? → A: Yes, any number.
- Q: Where do users find an event? → A: ~~Optional short path.~~ *Superseded 2026-12-15:* at `/events/:slug` and `/:slug`. There is no header entry. Promotion (themes, buttons, banners) is added later, per event.
- Q: How is the first event created? → A: A migration seeds it with the default outcomes and milestones. Its dates are left for the admin to fill in.
- Q: When does a milestone or top-place award come into existence? → A: When the active phase ends. *(Revised 2026-12-15: there is no wished-game draft before then; the game is chosen after the end.)*
- Q: Until when can a user re-pick after the admin rejects a choice? → A: *Revised 2026-12-15:* until «Получить приз до» (`claim_ends_at`).
- Q: Can the admin extend one award's deadline? → A: No. There are no per-award deadlines; the phase dates are the only deadlines.
- Q: A participant removes the Steam link from their profile. → A: *Superseded 2026-12-15:* events never read the user's profile links; the link is entered on the event page.
- Q: Who must be eligible for an award when the active phase ends? → A: Only participants eligible at that moment. A participant who is banned at that moment gets no award, even if unbanned later. Top places are calculated among eligible participants only. *(Revised 2026-12-15: there is no later recalculation; the admin annuls an award by hand.)*
- Q: Who sends system notifications? → A: A system account «Администрация»: a real user row that cannot log in and is hidden from user lists and search.
- Q: Which user notifications are in scope? → A: Award won, choice rejected, award delivered, and award annulled, all on-site. *(Revised 2026-12-15: no email copies.)*
- Q: How does the admin edit rules? → A: A form per mechanic, not raw JSON.
- Q: How is a game's price checked against the cap? → A: On save. A choice over the cap is refused. *(Revised 2026-12-15: no bulk price refresh.)*
- Q: What ranking do players see? → A: Their own place and points, plus a short top list (username and points).
- Q: Can participants withdraw, and can the admin disqualify? → A: *Superseded 2026-12-15:* neither exists.
- Q: The Steam price lookup fails (Steam down, timeout, no price). → A: The choice is saved and marked "price not checked"; the admin checks it in the queue.
- Q: How many players does the top list show? → A: A per-event setting, default 10; 0 hides it.
- Q: How does the frontend know which front end (e.g. the wheel) to render? → A: *Superseded 2026-12-15:* from an explicit `frontend` field. Null → the generic event page; a name the web does not know → an explicit error, never a silent fallback.

### Session 2026-12-13 (after `/speckit-analyze`)

- Q: Can the admin change an event after it has started? → A: *Revised 2026-12-15:* through the same «Настроить», with server-enforced limits (FR-004a). No separate override, no reason, no diff.
- Q: What does a hidden, draft or unknown event show? → A: A «Не найдено» page with a link to the feed, at both `/events/:slug` and `/:slug`.
- Q: A limited milestone prize runs out at fixing. → A: The participant gets the next lower milestone that still has stock.
- Q: What does cancelling do? → A: *Superseded 2026-12-15:* there is no cancel. The admin stops an event by moving its end to now.

### Session 2026-12-15 (review of PR #182)

- Q: How is an event published? → A: There is no publish step and no status. A record whose `starts_at` is empty or not yet reached is a draft and invisible. It goes live at `starts_at` by itself, so every save that sets `starts_at` must pass the full readiness check.
- Q: Is there an announcement before the start? → A: No. No `visible_from`, no announced or registration phase.
- Q: Which dates are there after the end? → A: One: «Получить приз до» (`claim_ends_at`). Until it, users choose and re-pick and the admin delivers. At it, every undelivered award is forfeited and the event is hidden.
- Q: How does a user join? → A: By entering the link to their Steam profile, where the gift goes, and pressing «Участвовать». Only `steamcommunity.com/profiles/<steamID64>` links are accepted; one Steam account can be in an event once.
- Q: Which eligibility conditions exist? → A: «Зарегистрирован до» (a timestamp compared with the user's `created_at`) and a minimum number of non-deleted shouts. Not being banned is always required.
- Q: What timezone counts? → A: Moscow, as a constant, for every event.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Take part in a points event and earn points (Priority: P1)

An eligible, logged-in user opens an event's page, joins by entering their Steam profile link, takes their allowed action for the day, and sees the points added and the distance to the next milestone.

**Why this priority**: The action loop is the event. Without it there are no points, no prizes and no reason to return daily.

**Independent Test**: Configure a points event with an allowance of 1 per calendar day. As an eligible user, join, act once and confirm the result and points are shown. Confirm that a second action the same day is refused and that the next available time is shown.

**Acceptance Scenarios**:

1. **Given** an active event and an eligible user who has not joined, **When** they open the page, **Then** they see a field «Ссылка на ваш профиль Steam, куда дарить подарок» and «Участвовать», and no way to act.
2. **Given** that user, **When** they submit a valid `profiles/<steamID64>` link, **Then** they become a participant with that link recorded. **When** a user who has not joined tries to act, **Then** the action is refused with a Russian message.
3. **Given** a participant who has not acted today (Moscow time), **When** they act, **Then** the server picks a weighted outcome, records it, and the front end shows that outcome and the new point total.
4. **Given** a participant who used today's allowance, **When** they try again (second click, second tab, parallel request, retried request), **Then** no extra action is recorded, and they see when the next action becomes available (00:00 Moscow time).
5. **Given** a participant who closes the tab while the front end is animating, **When** they reopen the page, **Then** the action is already recorded with its result and cannot be repeated that day.
6. **Given** a participant who missed a day, **When** the next day starts, **Then** they have exactly the per-day allowance; missed actions do not carry over.
7. **Given** an outcome worth 0 points, **When** a participant lands on it, **Then** the action is logged, uses up the allowance, and the total stays the same.
8. **Given** an action that fails (network or server error), **When** the error occurs, **Then** the front end stops with a Russian message and shows no points that were not recorded.
9. **Given** any time during the event, **When** a participant opens the page, **Then** they see their points, the milestones, the distance to the next one, their own place, and the top list (username and points; length set per event, default 10, hidden when 0).
10. **Given** a participant during the active phase, **When** they change their Steam link to another valid one, **Then** it is saved. After the end, only the admin can change it.

---

### User Story 2 - Win an award, choose a game, receive it (Priority: P1)

When the active phase ends, each eligible participant who reached a milestone or a top place gets an award. They choose a Steam game within the cap, the admin gifts it, and the participant is told at each step.

**Why this priority**: The real prize is the promise of the event. Points without a working choose-and-deliver path are worthless and break trust.

**Independent Test**: Give a participant 500+ points and end the active phase. Confirm one award for the 15 € prize exists, let the participant save a Steam store link within the cap, mark it delivered as admin, and confirm the participant sees it as delivered and gets a notification.

**Acceptance Scenarios**:

1. **Given** the end of the active phase, **When** awards are fixed, **Then** every participant eligible at that moment gets exactly one award (the highest milestone reached, or a top-place prize instead), awaiting a choice, and gets an "award won" notification asking them to choose.
2. **Given** an award awaiting a choice before «Получить приз до», **When** the participant saves a link to a Steam store game page whose current price is within the award's cap, **Then** it is saved as the award's game; they may change it until «Получить приз до».
3. **Given** a link that is not a Steam store game page, or a game whose price is over the cap, **When** they save it, **Then** it is refused with a Russian message and nothing is stored.
4. **Given** the Steam price lookup fails, **When** they save a valid store link, **Then** the choice is saved and marked "price not checked" for the admin.
5. **Given** the admin rejects a choice with a reason, **When** the participant opens the page, **Then** they see the reason, get a notification, and may pick another game for the same prize until «Получить приз до».
6. **Given** the admin marks an award delivered, **When** it is saved, **Then** the participant gets a notification and the page shows it as delivered.
7. **Given** «Получить приз до» passes, **When** it passes, **Then** every award not yet delivered (including rejected ones) becomes forfeited with its stock returned, and the event is no longer shown.
8. **Given** a participant who was banned when awards were fixed, **When** awards are fixed, **Then** they get no award.

---

### User Story 3 - Admin creates and configures an event (Priority: P1)

The admin creates an event in the admin panel. They set its title, slug, front end, mechanic, dates, eligibility, rules (through a form for the mechanic), the top list size, the gifting profile link, and its prizes. The event goes live by itself at its start time.

**Why this priority**: The platform's value is that a new event needs no code. Without admin creation, every event is a developer task.

**Independent Test**: Create a new points event entirely in the admin panel with three outcomes (one of them 0 points), two milestone prizes and one top-place prize, and a start time a minute ahead. Confirm it is «Не найдено» before the start, then reachable at `/:slug` and `/events/:slug`, and that a user can join and act.

**Acceptance Scenarios**:

1. **Given** the admin is editing an event, **When** they save dates that are out of order, **Then** the save is refused with a Russian message naming the problem.
2. **Given** an incomplete event (no end, no «Получить приз до», invalid rules, no prizes, an eligibility value left empty, or no gifting link with a Steam prize), **When** the admin saves it with a start time, **Then** the save is refused naming what is missing. Without a start time it is saved as a draft.
3. **Given** an event, **When** the admin edits its rules, **Then** they use a form for the event's mechanic (outcome rows with label, points, weight and jackpot marker; allowance; eligibility), never raw JSON. Invalid values (negative points, non-positive weights) are refused.
4. **Given** an event whose start time has passed, **When** the admin opens «Настроить», **Then** the rules are shown read-only and the server refuses any rule change. Prizes can only get a higher cap, more stock or a new title; past dates cannot change, and no date can move into the past (FR-004a).
5. **Given** a slug already used by another event, or one that clashes with an existing site route, **When** the admin saves it, **Then** the save is refused.
6. **Given** an event in its active or claiming phase, **When** a logged-in user opens it, **Then** it is shown. A draft or hidden event, and a path that matches no event, show a «Не найдено» page with a link to the feed, at both paths.
7. **Given** an event whose front end name the web does not know, **When** it is opened, **Then** the page shows «Оформление события не найдено» and logs the name, and never falls back to the generic page.
8. **Given** several live events at once, **When** users open their paths, **Then** each event runs independently.
9. **Given** a fresh database, **When** migrations run, **Then** the first event (winter sale, wheel front end) exists as a draft with the default outcomes and prizes and no dates. The admin fills in the dates and the missing values.
10. **Given** a running event, **When** the admin sets its end to now, **Then** the active phase stops and awards are fixed as at a normal end.

---

### User Story 4 - Admin works the award queue (Priority: P1)

After awards are fixed, the admin works a queue. Each entry shows the chosen game, its price against the cap and the recorded Steam profile. The admin delivers, rejects with a reason, annuls with a reason, or changes the Steam profile.

**Why this priority**: Every gift is sent by hand within a short window. Without a clear queue, the admin cannot deliver on time or catch abuse.

**Independent Test**: With several fixed awards at different caps, open the queue and confirm each entry shows game, price, cap, an over-cap or "price not checked" marker, and the Steam target. Then confirm that deliver, reject, annul and the profile change work, and that disallowed transitions are refused.

**Acceptance Scenarios**:

1. **Given** fixed awards, **When** the admin opens the queue, **Then** entries are listed highest cap first, with game link, last price, cap, a marker for over-cap or "price not checked", and the recorded Steam profile.
2. **Given** an award, **When** the admin delivers or rejects it (with a reason), **Then** the status changes only along allowed transitions. A delivered or forfeited award cannot change.
3. **Given** an award not yet final, **When** the admin annuls it with a reason, **Then** it is forfeited, its stock is returned, the prize goes to nobody, and the owner is notified with the reason.
4. **Given** a participant whose recorded Steam profile must change, **When** the admin changes it on one of their awards, **Then** the participant's undelivered awards go to the new profile, and the change is refused if that Steam account already belongs to another participant of the event.
5. **Given** the admin views a participant, **When** they open it, **Then** they see the participant's action log, points, recorded Steam profile and awards.

---

### User Story 5 - Eligibility and abuse protection (Priority: P1)

Only genuine members who meet the event's conditions can take part, and an outcome can't be forced, repeated, or redirected to someone else's Steam account.

**Why this priority**: Every fake or hijacked account that qualifies is direct prize cost. Protection is a launch requirement.

**Independent Test**: Try to join or act as a guest, a banned user, an account registered after the event's cutoff and an account with too few shouts: all are refused with an explanation. Join with a `/id/` link and confirm it is refused with the hint. Join a second account with the same steamID64 and confirm it is refused.

**Acceptance Scenarios**:

1. **Given** a logged-out visitor, **When** they open an event path or call any event action, **Then** the page requires login and every action is refused.
2. **Given** a logged-in user who fails any eligibility condition (registered at or after the cutoff, too few non-deleted shouts, banned), **When** they open the page, **Then** they see in Russian which conditions they do not meet and cannot join or act.
3. **Given** a participant, **When** they act or choose, **Then** eligibility is re-checked. A banned participant is refused.
4. **Given** a link of the form `steamcommunity.com/id/<name>`, **When** a user submits it, **Then** it is refused with a hint on where to find the `profiles/7656119…` link.
5. **Given** a Steam account already used by another participant of the event, **When** a second account joins or changes its link to it, **Then** it is refused with «Этот профиль Steam уже участвует».
6. **Given** a request to act outside the active phase, **When** it arrives, even one that started just before the end, **Then** it is refused and nothing is recorded.

### Edge Cases

- An action started at 23:59:59 Moscow time and committed after midnight counts for the day the server recorded it; the next day's allowance is still available.
- The end of the active phase arrives while an action is in progress: the action either completes inside the window or is refused. It is never half-recorded.
- A participant reaches a milestone on the last day: the award is created at the end like any other, and they choose a game during claiming.
- A participant never chooses a game: the award is forfeited at «Получить приз до».
- The chosen game's price rises above the cap between choice and gifting: the admin rejects with a reason, and the participant re-picks until «Получить приз до».
- The admin rejects a choice shortly before «Получить приз до» and the participant does not re-pick in time: the award is forfeited with the others.
- Two participants tie for a top place: whoever reached that total first ranks higher.
- A top-place winner turns out to be a cheat after fixing: the admin annuls the award with a reason. The prize does not move to the next participant.
- A participant is unbanned after awards were fixed without them: they get no award.
- The award-fixing or forfeit step runs twice: the second run changes nothing.
- Steam is unreachable when a participant saves a game: the choice is saved as "price not checked".
- A participant with fewer points than the lowest milestone at the end: no award.
- Two events are active at once: allowance, points and awards are fully separate per event.
- Stock of a limited prize runs out: no award beyond the stock is ever created. A participant who would have won it gets the next lower milestone that has stock.
- The same Steam account is submitted with and without a trailing slash, or in a different letter case: it is the same steamID64 and is refused for a second participant.

## Requirements *(mandatory)*

### Functional Requirements

**Events and mechanics**

- **FR-001**: The system MUST store each event as one record with: title, slug, mechanic, front end name (optional), the dates `starts_at`, `ends_at` and `claim_ends_at`, game rules, eligibility, the gifting profile link, the top list size, and prizes. There is no status field.
- **FR-002**: Each event MUST have exactly one mechanic. Only `points` exists in this feature. The mechanic and prize-kind structure MUST allow adding mechanics (quiz, bingo, bets, Secret Santa) and prize kinds later without changing the core.
- **FR-003**: An event's game rules MUST be validated against its mechanic's rule shape whenever the event is saved.
- **FR-004**: The admin edits an event through one editor, «Настроить», plus the normal edit for title, slug, description, front end and dates. Every save, through either, MUST run the same date-order, readiness and after-the-start checks on the server.
- **FR-004a**: Once the start time has passed, the server MUST refuse:
  - any change to the game rules or the mechanic
  - changing a date that has already passed, or moving a date into the past. A new `ends_at` up to 5 minutes in the past is taken as "now" and stored as the server's current time, so «Конец = сейчас» typed into the form stops the event instead of being refused
  - changing the slug (notification links and shared links point at it)
  - any prize change except raising a cap, adding stock, and editing a title

  Eligibility, the gifting link, the top list size, title, description and front end stay editable.
- **FR-005**: A later change to a mechanic MUST be backward compatible (new optional rule fields with defaults). A change that makes the same rules behave differently MUST be a new mechanic. Existing events MUST keep working unchanged.
- **FR-006**: Events MUST never be deleted and cannot be cancelled. To stop a running event, the admin moves its end to now.
- **FR-007**: Any number of events MAY be live at the same time, each fully independent.

**Paths and visibility**

- **FR-008**: Every event MUST be reachable at `/events/:slug` and at `/:slug`. The slug is unique and MUST NOT clash with an existing site route, including a route that matches by prefix (e.g. `admin-cup` would reach the admin panel). A draft, hidden or unknown event MUST show a «Не найдено» page with a link to the feed.
- **FR-009**: The frontend MUST choose the event's front end from the event's `frontend` field: empty means the generic event page; a name MUST be one the server lists, and the web MUST have it. A name the web does not have MUST show «Оформление события не найдено» and log it, never fall back to the generic page. A test MUST keep the server and web lists in sync. There MUST be no header entry for events in this feature.
- **FR-010**: Events MUST be invisible to logged-out visitors: the paths require login and every event action refuses guests. A guest at any single-segment path that is not a site route, known event or not, gets the login prompt, so guests cannot tell which events exist.

**Phases and time**

- **FR-011**: Phases MUST be a fixed, ordered list. Each phase is a half-open range, start included, end excluded:
  - draft: until `starts_at`, or forever while `starts_at` is empty. Invisible.
  - active: from `starts_at` to `ends_at`
  - claiming: from `ends_at` to `claim_ends_at`
  - hidden: from `claim_ends_at`. Invisible.
- **FR-012**: On every save, the system MUST refuse dates that are not in order (`starts_at < ends_at < claim_ends_at`). Because an event goes live by itself, a save that sets the start MUST also require:
  - an end and a «Получить приз до»
  - valid game rules with at least one outcome, and at least one prize
  - the official gifting profile link when it has `steam_gift` prizes
  - a value for every eligibility condition that is switched on but left empty (e.g. the seeded registration cutoff)
- **FR-013**: The phase MUST be decided by the server's clock alone, never by the user's device. The end of the active phase MUST be a hard stop, including for a request already in progress at the boundary.
- **FR-014**: Anything counted in calendar days MUST use Moscow time, a single constant in code, computed by the server.

**Eligibility**

- **FR-015**: Eligibility MUST be configurable per event, with these optional conditions:
  - registered before a given moment: the user's registration timestamp MUST be strictly earlier
  - at least N non-deleted shouts

  Not being banned MUST always be required. Events MUST NOT read the user's profile links.
- **FR-016**: Eligibility MUST be re-checked on every join, action and choice, and on every page load. An ineligible user MUST see, in Russian, which conditions they do not meet.

**Participation**

- **FR-017**: Joining MUST be explicit, during the active phase only: the user enters the link to their Steam profile and presses «Участвовать». Acting without having joined MUST be refused.
- **FR-018**: A participant record MUST hold, per user per event: points, per-mechanic progress, and the Steam profile link with its steamID64. Every participant is active; there is no withdrawing or disqualification.

**Points mechanic**

- **FR-021**: A participant MUST get N actions per period. In this feature the period is a calendar day in Moscow time, and N defaults to 1. Unused actions MUST NOT carry over. The limit MUST hold under double clicks, multiple tabs, parallel requests and retries. The time of the next available action MUST be shown.
- **FR-022**: Each action MUST earn points from the event's point source. The only source in this feature is a weighted random draw over outcomes. Each outcome has points (≥ 0), a positive integer weight, a Russian label and an optional jackpot marker. A 0-point outcome MUST be allowed and MUST use up the allowance like any other.
- **FR-023**: The server alone MUST pick each result with a secure random source and MUST record it before responding. Closing, cancelling or retrying MUST NOT produce a different or extra result.
- **FR-024**: The outcomes and weights MAY be sent to the client so a front end can draw them. The client MUST NOT be able to influence the result.
- **FR-025**: A participant's points MUST equal the sum of their logged actions. They MUST never decrease and MUST NOT be editable directly.
- **FR-026**: Every participant action MUST be logged, append-only, and never edited or deleted. The log is the source of truth for points, allowance, disputes and statistics.
- **FR-027**: The event page MUST show the participant's points, the milestones, the distance to the next one, their own place, and a top list (username and points) whose length is a per-event setting from 0 to 50, default 10; 0 hides it. The top list MUST exclude banned users and the system account.

**Prizes and awards**

- **FR-028**: Each prize MUST have a kind. Each kind has its own settings and limits, and each event chooses which kinds it offers. The only kind in this feature is `steam_gift`, with: quantity (empty means unlimited), price cap, currency, and the Steam store country whose prices count (default NL, the main gifter's store).
- **FR-029**: Each prize MUST say how it is won. This feature supports exactly two ways:
  - **milestone**: reaching N points
  - **top place**: rank R when the active phase ends

  Room MUST be left for other ways (an instant prize from one action, spending points, a raffle), but they are not built.
- **FR-030**: When the active phase ends, the system MUST fix awards for participants eligible at that moment (not banned, still meeting eligibility):
  - one award per participant, for the highest milestone reached only, never lower ones as well. One award per participant is a fixed rule, not a setting
  - when a limited milestone prize is out of stock, the participant gets the next lower milestone that has stock, or nothing if none has
  - top-place prizes go to the top eligible participants and replace their milestone award
  - ties go to whoever reached the total first
  - every award starts awaiting a choice
- **FR-031**: A limited prize MUST never be awarded more times than its quantity, even under parallel requests.
- **FR-032**: An award MUST record:
  - the event, the user and the prize
  - the action that led to it (empty for milestone and top-place awards)
  - status
  - the choice
  - the gift target
  - the rejection or annulment reason
  - delivery time
- **FR-033**: Award status MUST move only along these transitions; anything else MUST be refused:
  - awaiting choice → chosen
  - chosen → chosen (the user changes the game during claiming)
  - chosen → delivered
  - chosen → rejected → chosen (re-pick)
  - any non-final status → forfeited, with one of two reasons: «Получить приз до» passed, or the admin annulled it with a reason

  A rejection MUST NOT be a forfeit. Every forfeit MUST return its stock. An award MUST never move to another participant. Delivered and forfeited MUST be final.
- **FR-035**: An award's choice MUST be settable and changeable during the claiming phase, including a re-pick after a rejection.
- **FR-036**: When a choice is saved, the system MUST look up the game's price in the prize's store country and currency by its store ID, never fetching the address the user typed. It MUST refuse a choice over the prize's cap. If the lookup fails, the choice MUST be saved and marked "price not checked".
- **FR-037**: A price cap MUST mean the price in the prize's store country (NL for the first event, in EUR) at gifting time, sale discounts included. Value left under the cap MUST NOT carry over. The queue shows the price saved at choice time; the admin checks the live Steam price before «Подарено» and rejects the choice if it is now over the cap.
- **FR-038**: When «Получить приз до» passes, every undelivered award MUST become forfeited and the event MUST be hidden.
- **FR-039**: The award-fixing and forfeit steps MUST give the same result if run more than once, and the phase checks MUST NOT depend on them having run.
- **FR-040**: Rewards MUST be prizes of the configured kinds only. There MUST be no cash-out, purchase of points, paid actions, or transfer of points between users.

**Steam protection**

- **FR-041**: The Steam profile link MUST be entered on the event page when joining, and gifts MUST go only to the recorded profile. The participant MAY change it during the active phase; afterwards only the admin can.
- **FR-042**: Only links of the form `steamcommunity.com/profiles/<steamID64>` MUST be accepted, after the same checks as the profile editor's Steam link. A `/id/<name>` link MUST be refused with a hint on where to find the numeric link. One steamID64 MUST be held by at most one participant per event, enforced by the database.
- **FR-043**: Users' network addresses MUST NOT be stored.

**Admin**

- **FR-044**: The admin panel MUST let the admin create and edit events, their rules (through a form per mechanic, not raw JSON), eligibility, settings and prizes.
- **FR-045**: The admin panel MUST show participants with their points, recorded Steam profile, awards and action log (read-only).
- **FR-046**: The admin panel MUST provide an award queue, highest cap first, showing:
  - game link and last price against the cap
  - an over-cap or "price not checked" marker
  - the recorded Steam profile

  It MUST offer these actions:
  - deliver
  - reject with a reason
  - annul with a reason
  - change the participant's recorded Steam profile
- **FR-047**: Delivery MUST be allowed only for a chosen award, before «Получить приз до».

**Notifications**

- **FR-050**: Users MUST get on-site notifications when an award is created (asking them to choose), when a choice is rejected (with the reason), when an award is delivered, and when the admin annuls it (with the reason). The forfeit at «Получить приз до» sends none. These follow the site's existing 14-day notification retention. A notification refers to its award through a generic `payload`; one whose award cannot be loaded still renders, without the event part.
- **FR-051**: Event notifications MUST be sent by a system account «Администрация». It is a real user row that cannot log in, and it MUST be excluded from every user list and user search.

**Abuse limits and language**

- **FR-054**: Event actions, joins, link changes and choices MUST be rate-limited at least as strictly as shout creation.
- **FR-055**: All user-visible text MUST be in Russian with correct plurals (очко/очка/очков, попытка/попытки/попыток).
- **FR-056**: No event, prize, participant, action or award record MUST ever be hard-deleted. A prize removed before the start is marked retired and hidden everywhere. Banned users are kept, not removed.

**First event (seeded)**

- **FR-057**: A migration MUST seed the first event as a draft with no dates:
  - Slug `winter-sale-2026` and the winter sale title, front end `winter-wheel`, allowance 1 per day.
  - Outcomes: +10 (29.1%), +20 (25%), +30 (18%), +50 (12%), +75 (8%), +100 (5%), +200 (2%), «Джекпот» +500 (0.7%), «Суперджекпот» +1000 (0.2%). No 0-point outcome.
  - Milestone prizes: 300 → Steam game up to 5 €; 500 → up to 15 €; 1100 → up to 30 €.
  - Top-place prize: rank 1 → up to 100 €.
  - All prizes unlimited, in EUR.
  - Eligibility: registered before a cutoff (switched on, value set by the admin) and at least 1 shout.
  - Top list 10. No gifting profile link yet.
- **FR-058**: The wheel front end MUST draw slices in proportion to the outcome weights, so jackpots are visibly thin. The spin MUST start on press and settle on the server's result. The page MUST name the official gifting Steam profile and state «мы никогда не просим пароль или оплату».

*(FR-019, FR-020, FR-034, FR-048, FR-049, FR-052 and FR-053 were removed on 2026-12-15; their numbers are not reused.)*

### Key Entities

- **Event**: one time-boxed event. Holds title, slug, mechanic, front end name, the three dates, game rules, eligibility, gifting profile link, top list size, and markers for the end-of-phase steps.
- **Prize**: something an event offers. Holds kind, title, quantity and remaining, price cap and currency, how it is won (milestone threshold or top rank), kind-specific settings, and a retired marker.
- **Participant**: one user in one event. Holds points, per-mechanic progress, the Steam profile link and its steamID64, and the times of joining and the last action.
- **Action**: one logged participant action. Holds kind, the calendar day it counts for, points earned, input, result, and time. Append-only.
- **Award**: one prize won by one user. Holds the prize, the action that led to it (if any), status, choice, gift target, reason, and delivery time.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can create and configure a new points event with outcomes, milestones and a top-place prize, entirely in the admin panel, in under 15 minutes and with no code change.
- **SC-002**: A new front end for the points system (e.g. a second visual) can be added with no change to the server's behaviour beyond adding its name to the list of front ends.
- **SC-003**: No participant ever records more actions in a period than the event allows, and no action is ever recorded after the active phase ends. This is verified by an audit of the action log after each event.
- **SC-004**: No limited prize is ever awarded more times than its quantity.
- **SC-005**: Every award ends as delivered or forfeited by «Получить приз до». Nothing is delivered afterwards, and every rejection and annulment carries a reason.
- **SC-006**: No gift goes to a Steam profile other than the one the participant entered or the admin set.
- **SC-007**: A participant sees their action's result within 5 seconds of acting under normal conditions.
- **SC-008**: The admin can process one queued award (check, gift, mark delivered) in under 2 minutes of panel time.

## Assumptions

- The first event is a winter sale shown as a wheel. Its dates are not part of this spec; the admin sets them.
- Gifts are sent manually from the admin's own EUR-region Steam account; Steam offers no interface to automate gifting.
- Users without a PC can contact the administration; this is handled case by case and needs no feature.
- The existing notification system, rate limiter, Steam store proxy, Steam link validation and admin panel are reused.
- Expected participation per event is small (tens of users, not thousands). One admin runs events, and events are rare.

## Out of Scope

- Other mechanics: quiz, bingo, bets, Secret Santa (pairs or pool), and gift or key exchange tables. Only the mechanic and prize-kind structure must be able to take them.
- Other point sources (fixed points, answers, tasks) and other ways to win prizes (instant, shop, raffle).
- Themes, banners, header entries, and visual configuration as event settings. Front ends other than the wheel. The wheel front end is designed by hand.
- A full leaderboard page, live win tickers, and jackpot toasts. The short top list on the event page is in scope.
- Admin email alerts and digests, multi-account timing flags.
- A user's participation history page.
- Prize kinds other than `steam_gift`.
- Per-award deadline extensions.
- Removed on 2026-12-15, to come back as separate features if needed:
  - email copies of notifications (outbox, Resend, a sending worker)
  - an admin audit log
  - disqualifying and reinstating participants, and recalculating winners (a prize moving to the next participant)
  - withdrawing from an event
  - a manual profile check before delivery
  - bulk price refresh in the admin panel
  - choosing a game during the active phase
  - a separate after-the-start editor with a reason and a diff
  - cancelling an event, a publish step, and an event status
  - an announcement or registration phase before the start, and a fulfilment or results phase after the end
  - per-event timezones, short paths, mechanic versions
  - a «shouts counted before» cutoff and a minimum account age in days
  - reading the user's profile links, and a per-Steam-profile participant limit above 1
  - `/id/<name>` Steam links (would need a Steam API key)

## Technical Constraints

The technical design (schema, modules, time gate, concurrency, jobs, routes, required tests) is kept separately in [technical-constraints.md](./technical-constraints.md), revised by [review-changes.md](./review-changes.md). Where they differ, review-changes.md and this spec win.
