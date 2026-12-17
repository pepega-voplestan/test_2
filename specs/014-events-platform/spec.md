# Feature Specification: Events («События») with a points mechanic

**Feature Branch**: `014-events-platform`

**Created**: 2026-12-13 · **Consolidated**: 2026-12-16. This spec describes the end state. It absorbs the two engineer reviews ([review-changes.md](./review-changes.md), [review-changes-2.md](./review-changes-2.md)), which are kept as the record of how decisions were reached.

**Status**: Ready for implementation (consolidated)

**Input**: User description, kept verbatim in [input.md](./input.md).

## Overview

Vopley runs rare, time-boxed events where users take part and win Steam games. This feature ships the first one, a winter-sale wheel, built from two parts:

- **The event shell**, the same for every event: an address, dates and phases, eligibility, joining with a Steam profile, awards and their delivery (game choice, admin queue, deadlines), notifications, and the page frame. In short: an event whose rewards are Steam games gifted by the admin.
- **The points mechanic**: how a participant earns a reward in this kind of event. A limited number of plays per day, each scored by a weighted draw; points turn into rewards through milestones and top places. The mechanic owns its rules, its rewards, its data, its endpoints, its page and its award calculation.

A **front end** is a visual skin for one mechanic. The wheel (`winter-wheel`) is the first skin of the points mechanic; dice or scratch cards would be others, with no server change.

**Built for the next mechanic, not for every mechanic.** A new mechanic that fits the shell (rewards are Steam games the admin gifts) is new code beside the points mechanic: its own module, tables and page. A mechanic that does not fit the shell, such as Secret Santa (gifts go from user to user), is a separate feature that reuses pieces of this one (slug routing, eligibility, the phase gate, notifications). Nothing here is designed around guesses about it.

Context: a small blog, one admin, rare events. The feature keeps what protects prizes and data or would be expensive to add later.

## Decisions

The current answers to every question raised so far. How they were reached is in the review files and the git history.

- **Joining**: explicit, during the active phase only, by submitting one's Steam profile: a `profiles/<steamID64>` or `id/<name>` link, a bare nickname or a bare steamID64. A nickname is resolved to its steamID64 on Steam. One Steam account per event.
- **Address**: `/events/:slug` and `/:slug`. No header entry; promotion is added per event later.
- **Visibility**: draft and hidden events, and unknown paths, show «Не найдено». After «Выбрать игру до» the page stays visible, read-only, until every award is delivered or annulled; then the event is hidden. Guests get the login prompt at any such path.
- **Phases**: draft until `starts_at` → active → claiming until `claim_ends_at` («Выбрать игру до») → delivering (read-only, while any award is open) → hidden. No status, no publish step, no cancel: an event goes live at `starts_at` by itself, and is stopped early by moving `ends_at` to now.
- **Rewards**: configured inside the mechanic's rules (`game_config.rewards`), not as stock. Unlimited. Frozen with the rules at the start.
- **Awards**: fixed when the active phase ends, one per participant: a top place if they hold one, otherwise the highest milestone reached. Each award keeps a copy of the reward it was given.
- **Eligibility**: «Зарегистрирован до» (a timestamp) and a minimum number of non-deleted shouts, plus not banned. Checked at join, on every play, and on page load. When awards are fixed and when a winner chooses a game, only bans are re-checked, so the shown ranking and the awards always agree and a won award stays choosable.
- **Choosing a game**: during claiming: choose, change, or re-pick after a rejection.
- **Price**: not checked by the system. The admin checks the game's price on Steam by hand before gifting and rejects a game over the cap. Caps are in EUR for every event. An automatic check may come later as its own feature.
- **Deadlines**: one date after the end, «Выбрать игру до»; after it nobody can choose, and the page is read-only until the last award is final. Nothing changes an award by itself: the admin gifts or annuls whatever is left, by hand, at any time.
- **Notifications**: on-site only, from the system account «Администрация»: award won, choice rejected, delivered, annulled.
- **Time**: Moscow time, one constant, for calendar days and for every date the admin enters or sees.
- **Top list**: a per-event points setting, default 10, 0 hides it; editable after the start.
- **Removed and not coming back in this feature**: email copies, an audit log, disqualifying, recalculating winners, withdrawing, a manual profile check, any automatic price check, choosing a game during the event, an announcement or registration phase, per-event time zones, short paths, mechanic versions, prize stock and prize kinds.

## Glossary

- **Play** («ход», «попытка»): one turn of a points participant. Endpoint `POST /act`; stored as a row of `event_points_spins`; DTO fields `plays_left`, `next_play_at`. "Spin" is the wheel front end's word for it.
- **Reward** («награда»): an entry of the rules (`game_config.rewards`): a title, a cap, and a milestone or a place.
- **Award** («приз»): one reward won by one participant, with its own status. The admin works awards in «Очередь призов».
- **Annul** («Аннулировать»): the admin action that moves an award to the status `forfeited`. Only the admin forfeits.
- **Choose** («выбрать игру»): save a game for an award; `can_choose` says whether it is allowed now, on the award and in its notification.

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Take part in a points event and earn points (Priority: P1)

An eligible, logged-in user opens an event's page, joins by entering their Steam profile link, plays their allowed turn for the day, and sees the points added and the distance to the next reward.

**Why this priority**: The play loop is the event. Without it there are no points, no rewards and no reason to return daily.

**Independent Test**: Configure a points event with an allowance of 1 per calendar day. As an eligible user, join, play once and confirm the result and points are shown. Confirm that a second play the same day is refused and that the next available time is shown.

**Acceptance Scenarios**:

1. **Given** an active event and an eligible user who has not joined, **When** they open the page, **Then** they see a field «Ссылка на ваш профиль Steam, куда дарить подарок» and «Участвовать», and no way to play.
2. **Given** that user, **When** they submit a valid `profiles/<steamID64>` link, **Then** they become a participant with 0 points. **When** a user who has not joined tries to play, **Then** it is refused with a Russian message.
3. **Given** a participant who has not played today (Moscow time), **When** they play, **Then** the server picks a weighted outcome, records it, and the front end shows that outcome and the new point total.
4. **Given** a participant who used today's allowance, **When** they try again (second click, second tab, parallel request, retried request), **Then** no extra play is recorded, and they see when the next play becomes available (00:00 Moscow time).
5. **Given** a participant who closes the tab while the front end is animating, **When** they reopen the page, **Then** the play is already recorded with its result and cannot be repeated that day.
6. **Given** a participant who missed a day, **When** the next day starts, **Then** they have exactly the per-day allowance; missed plays do not carry over.
7. **Given** an outcome worth 0 points, **When** a participant lands on it, **Then** the play is recorded, uses up the allowance, and the total stays the same.
8. **Given** a play that fails (network or server error), **When** the error occurs, **Then** the front end stops with a Russian message and shows no points that were not recorded.
9. **Given** any time during the event, **When** a participant opens the page, **Then** they see their points, the rewards, the distance to the next one, their own place, and the top list (username and points; length set per event, hidden when 0).
10. **Given** a participant during the active phase, **When** they change their Steam link to another valid one, **Then** it is saved. After the end, only the admin can change it.

---

### User Story 2 - Win an award, choose a game, receive it (Priority: P1)

When the active phase ends, each participant who reached a milestone or a top place gets an award. They choose a Steam game within the cap, the admin gifts it, and the participant is told at each step.

**Why this priority**: The real prize is the promise of the event. Points without a working choose-and-deliver path are worthless and break trust.

**Independent Test**: Give a participant 500+ points and end the active phase. Confirm one award for the 15 € reward exists, let the participant save a Steam store link within the cap, mark it delivered as admin, and confirm the participant sees it as delivered and gets a notification.

**Acceptance Scenarios**:

1. **Given** the end of the active phase, **When** awards are fixed, **Then** every participant who is not banned at that moment and has earned a reward gets exactly one award (their top place, or else the highest milestone reached), awaiting a choice, and gets an "award won" notification.
2. **Given** an award awaiting a choice before «Выбрать игру до», **When** the participant saves a link to a Steam store game page, **Then** it is saved as the award's game, with the cap shown next to it; they may change it until «Выбрать игру до».
3. **Given** a link that is not a Steam store game page, **When** they save it, **Then** it is refused with a Russian message and nothing is stored.
4. **Given** a game over the cap, **When** the participant saves it, **Then** it is saved; the admin finds it over the cap when checking and rejects it with a reason.
5. **Given** the admin rejects a choice with a reason before «Выбрать игру до», **When** the participant opens the page, **Then** they see the reason, get a notification, and may pick another game for the same award until «Выбрать игру до».
6. **Given** the admin marks a chosen award delivered, **When** it is saved, **Then** the participant gets a notification and the page shows it as delivered.
7. **Given** «Выбрать игру до» passes, **When** a participant opens the page, **Then** it is read-only: they see their award's status but cannot choose, and no award has changed status. **When** the last award is delivered or annulled, **Then** the event is no longer shown.
8. **Given** a participant who is banned when awards are fixed, **When** awards are fixed, **Then** they get no award.

---

### User Story 3 - Admin creates and configures an event (Priority: P1)

The admin creates an event in the admin panel: title, slug, mechanic, front end, dates. In «Настроить» they set the mechanic's rules and rewards and the eligibility. The event goes live by itself at its start time.

**Why this priority**: A new event of an existing mechanic needs no code.

**Independent Test**: Create a new points event entirely in the admin panel with three outcomes (one of them 0 points), two milestone rewards and one top-place reward, and a start time a minute ahead. Confirm it is «Не найдено» before the start, then reachable at `/:slug` and `/events/:slug`, and that a user can join and play.

**Acceptance Scenarios**:

1. **Given** the admin is editing an event, **When** they save dates that are out of order, **Then** the save is refused with a Russian message naming the problem.
2. **Given** an incomplete event (a missing date, invalid rules, no rewards, or an eligibility value left empty), **When** the admin saves it with a start time, **Then** the save is refused naming what is missing. Without a start time it is saved as a draft.
3. **Given** an event, **When** the admin edits its rules, **Then** they use the mechanic's form (outcome rows with label, points, weight and jackpot; allowance; rewards; top list size), never raw JSON. Invalid values are refused, including a reward with both or neither of a points threshold and a place.
4. **Given** an event whose start time has passed, **When** the admin opens «Настроить», **Then** the rules and rewards are read-only and the server refuses any change to them, except the top list size. Past dates cannot change, and no date can move into the past.
5. **Given** a slug already used, or one that clashes with an existing site route, **When** the admin saves it, **Then** the save is refused.
6. **Given** a front end that belongs to another mechanic, **When** the admin saves it on an event, **Then** the save is refused.
7. **Given** an event whose front end name the web does not know, **When** it is opened, **Then** the page shows «Оформление события не найдено» and logs the name, never another page.
8. **Given** the admin enters any date or time, in either form, **When** they save, **Then** it is taken as Moscow time and shown back as Moscow time, labelled «(МСК)».
9. **Given** several live events at once, **When** users open their paths, **Then** each event runs independently.
10. **Given** a fresh database, **When** migrations run, **Then** the winter event exists as a draft with the default outcomes and rewards and no dates.
11. **Given** a running event, **When** the admin sets its end to now, **Then** the active phase stops and awards are fixed as at a normal end.

---

### User Story 4 - Admin works the award queue (Priority: P1)

After awards are fixed, the admin works a queue. Each entry shows the chosen game's store link, the reward's cap, and the participant's Steam profile. The admin checks the price on Steam by hand. The admin delivers, rejects with a reason, annuls with a reason, or changes the Steam profile.

**Why this priority**: Every gift is sent by hand. Without a clear queue, the admin cannot deliver or catch abuse.

**Independent Test**: With several fixed awards at different caps, open the queue and confirm each entry shows the game link, the cap and the Steam profile. Then confirm that deliver, reject, annul and the profile change work, and that disallowed transitions are refused.

**Acceptance Scenarios**:

1. **Given** fixed awards, **When** the admin opens the queue, **Then** entries are listed highest cap first, with the game link, the cap, the Steam profile, and a reminder to check the price on Steam before «Подарено».
2. **Given** a chosen award, **When** the admin presses «Подарено», **Then** it is delivered.
3. **Given** a chosen award before «Выбрать игру до», **When** the admin rejects it with a reason, **Then** the user can re-pick. After «Выбрать игру до», «Отклонить» is refused: the admin gifts or annuls.
4. **Given** an award not yet final, **When** the admin annuls it with a reason, **Then** it is forfeited, the reward goes to nobody, and the owner is notified with the reason.
5. **Given** an award left after «Выбрать игру до» (chosen, awaiting a choice or rejected), **When** the admin delivers a chosen one or annuls any of them, **Then** it works as before the deadline, and the participant sees the result on the still-visible page.
6. **Given** a participant whose Steam profile must change, **When** the admin changes it from one of their awards, **Then** the gift goes to the new profile, and the change is refused if that Steam account already belongs to another participant of the event.

---

### User Story 5 - Eligibility and abuse protection (Priority: P1)

Only genuine members who meet the event's conditions can take part, and an outcome can't be forced, repeated, or redirected to someone else's Steam account.

**Why this priority**: Every fake or hijacked account that qualifies is direct prize cost.

**Independent Test**: Try to join or play as a guest, a banned user, an account registered after the cutoff and an account with too few shouts: all are refused with an explanation. Join with a `/id/` link and confirm the hint. Join a second account with the same steamID64 and confirm it is refused.

**Acceptance Scenarios**:

1. **Given** a logged-out visitor, **When** they open an event path or call any event endpoint, **Then** the page requires login and every request is refused.
2. **Given** a logged-in user who fails any condition (registered at or after the cutoff, too few non-deleted shouts, banned), **When** they open the page, **Then** they see in Russian which conditions they do not meet and cannot join or play.
3. **Given** a participant, **When** they play, **Then** eligibility is re-checked and a failing participant is refused; **When** they choose a game for an award, **Then** only a ban refuses them.
4. **Given** a link of the form `steamcommunity.com/id/<name>` or just the nickname, **When** submitted, **Then** it is resolved to the steamID64 on Steam and the user joins; an unknown nickname is refused with a hint, and when Steam does not answer the user is asked to retry or paste the `profiles/7656119…` link.
5. **Given** a Steam account already used by another participant of the event, **When** a second account joins or changes its link to it, **Then** it is refused with «Этот профиль Steam уже участвует».
6. **Given** a request to play outside the active phase, **When** it arrives, even one that started just before the end, **Then** it is refused and nothing is recorded.

### Edge Cases

- A play started at 23:59:59 Moscow time and committed after midnight counts for the day the server recorded it.
- The end of the active phase arrives while a play is in progress: it either completes inside the window or is refused, never half-recorded.
- A participant reaches a milestone on the last day: the award is created at the end like any other.
- A participant never chooses a game: the award stays «Ждёт выбора» after «Выбрать игру до» until the admin annuls it.
- The game is over the cap when the admin checks (chosen over the cap, or the price rose after a sale ended): the admin rejects with a reason and the participant re-picks until «Выбрать игру до».
- The admin rejects a choice shortly before «Выбрать игру до» and the participant does not re-pick in time: the award stays rejected until the admin annuls it.
- The admin has not delivered a chosen award by «Выбрать игру до»: it stays in the queue and the page stays read-only. Once the last award is final the event is hidden, and its notifications no longer link to the page.
- An event ends with no awards at all: it is hidden right at «Выбрать игру до».
- Two participants tie on points: whoever reached that total first ranks higher; if both have none, whoever joined first.
- A top-place winner turns out to be a cheat: the admin annuls the award with a reason. The reward does not move to the next participant.
- A participant deletes shouts after their last play and falls below the minimum: the award is still fixed and they can still choose its game (eligibility is an entry condition; only bans are re-checked at the end and at choice).
- A participant is unbanned after awards were fixed without them: they get no award.
- The award-fixing step runs twice: the second run changes nothing.
- Two events are active at once: allowance, points and awards are separate per event.
- The same Steam account submitted with and without a trailing slash, or in another letter case: the same steamID64, refused for a second participant.

## Requirements *(mandatory)*

### Functional Requirements

**Events, the shell and mechanics**

- **FR-001**: Each event MUST be one record with: title, description, slug, mechanic, front end (optional), the dates `starts_at`, `ends_at` and `claim_ends_at`, the mechanic's rules (`game_config`, rewards included), and eligibility. There is no status field. The mechanic is chosen at creation and MUST never change.
- **FR-002**: The shell MUST NOT hold mechanic data. Events, participants and awards carry only what every event has. A mechanic MUST own its rules (with rewards), its tables (`event_<mechanic>_*`), its player endpoints, its part of the page state, its default page, its admin form and read-only admin views, and the calculation of awards at the end, through the interface in [contracts/mechanic-interface.md](./contracts/mechanic-interface.md). Only `points` exists.
- **FR-003**: An event's rules MUST be validated against its mechanic's schema on every save.
- **FR-004**: The admin edits an event through the normal edit (title, slug, description, front end, dates) and one editor, «Настроить» (rules, eligibility). Every save, through either, MUST run the same date, readiness and after-the-start checks on the server.
- **FR-004a**: Once the start time has passed, the server MUST refuse:
  - any change to the rules or rewards, except the top list size
  - any change to the slug
  - changing a date that has passed, or moving a date into the past. A new `ends_at` up to 5 minutes in the past is stored as the server's current time, so «Конец = сейчас» stops the event.

  Eligibility, title, description and front end stay editable. The mechanic is set when the event is created and never changes (FR-001).
- **FR-005**: A later change to a mechanic MUST be backward compatible (new optional rule fields with defaults). A change that makes the same rules behave differently MUST be a new mechanic.
- **FR-006**: Events MUST never be deleted and cannot be cancelled. To stop a running event, the admin moves its end to now.
- **FR-007**: Any number of events MAY be live at once, each independent.

**Paths, visibility and front ends**

- **FR-008**: Every event MUST be reachable at `/events/:slug` and `/:slug`. The slug is unique and MUST NOT clash with a site route, including by prefix (`admin*`, `workers*`). A draft, hidden or unknown event MUST show «Не найдено» with a link to the feed.
- **FR-009**: The server MUST list the front ends with the mechanic each belongs to (`winter-wheel` → `points`) and refuse a front end of another mechanic. Empty means the mechanic's default page. A name the web does not have MUST show «Оформление события не найдено» and log it. A test MUST keep the server and web lists, mechanics included, in sync. No header entry for events.
- **FR-010**: Events MUST be invisible to guests: the paths require login and every event endpoint refuses guests. A guest at any single-segment path that is not a site route gets the login prompt, so guests cannot tell which events exist.

**Phases and time**

- **FR-011**: Phases are half-open ranges, start included:
  - draft: until `starts_at`, or forever while it is empty. Invisible.
  - active: `starts_at` to `ends_at`
  - claiming: `ends_at` to `claim_ends_at` («Выбрать игру до»)
  - delivering: from `claim_ends_at` while awards are not fixed yet, or while the event has any award awaiting a choice, chosen or rejected. Visible, read-only.
  - hidden: from `claim_ends_at` once awards are fixed and every one is delivered or forfeited, or there are none. Invisible.

  Join and play need active and choosing needs claiming, decided by the dates alone; the fixing marker and the open-award count only decide between delivering and hidden, so a late fixing never makes the event disappear and reappear.
- **FR-012**: Every save MUST refuse dates out of order (`starts_at < ends_at < claim_ends_at`). Every save that leaves the start set MUST also require all three dates, valid rules with at least one reward, and a value for every eligibility condition switched on but left empty.
- **FR-013**: The phase MUST be decided by the server's clock alone. The end of the active phase MUST be a hard stop, including for a request in progress at the boundary.
- **FR-014**: Calendar days MUST use Moscow time, one constant in code. Every date and time in the admin panel MUST be entered and shown in Moscow time, labelled «(МСК)».

**Eligibility**

- **FR-015**: Eligibility MUST be configurable per event with these optional conditions: registered strictly before a given moment; at least N non-deleted shouts. Not being banned MUST always be required. Events MUST NOT read the user's profile links.
- **FR-016**: Eligibility MUST be checked on join, on every play, and on every page load, and while the event is active an ineligible user MUST see which conditions they do not meet. When awards are fixed and on every game choice, only bans MUST be re-checked, so the ranking shown during the event is the ranking awards follow and a won award cannot be lost to a later shout deletion.

**Participation**

- **FR-017**: Joining MUST be explicit, during the active phase only: the user enters their Steam profile link and presses «Участвовать». The mechanic sets up its own per-participant data in the same step. Playing without having joined MUST be refused.
- **FR-018**: A participant record MUST hold only the user, the event, the steamID64 and the join time. The Steam profile link is derived from the steamID64. Every participant is active; there is no withdrawing or disqualification.

**Points mechanic**

- **FR-021**: A participant MUST get N plays per calendar day (Moscow time), N from 1 to 100, default 1. Unused plays MUST NOT carry over. The limit MUST hold under double clicks, multiple tabs, parallel requests and retries. The time of the next play MUST be shown.
- **FR-022**: Each play MUST earn points from a weighted random draw over 2 to 24 outcomes. Each outcome has points (≥ 0), a positive integer weight, a Russian label and an optional jackpot marker. A 0-point outcome MUST use up the allowance like any other.
- **FR-023**: The server alone MUST pick each result with a secure random source and record it before responding. Closing, cancelling or retrying MUST NOT produce a different or extra result.
- **FR-024**: The outcomes and weights MAY be sent to the client so a front end can draw them. The client MUST NOT influence the result.
- **FR-025**: A participant's points MUST equal the sum of their recorded plays, never decrease, and never be edited directly.
- **FR-026**: Every play MUST be recorded append-only, never edited or deleted; the record is the source of truth for points, allowance and disputes.
- **FR-027**: The page MUST show the participant's points, the rewards, the distance to the next milestone, their own place, and a top list (username and points) of a length from 0 to 50 set in the rules, default 10; 0 hides it. Place and top list MUST rank participants who are not banned, excluding the system account, in the same order awards follow.
- **FR-028**: The points rules MUST hold the rewards: a non-empty list where each entry has a Russian title, a price cap, and exactly one of a points threshold (`min_points`) or a place (`top_rank`). Thresholds MUST be unique; places MUST be unique and run 1..n without gaps. Rewards are unlimited.
- **FR-029**: Other ways to earn a reward (an instant prize per play, spending points, a raffle) are not built; a mechanic is where they would live.
- **FR-030**: When the active phase ends, the points mechanic MUST compute awards over the participants who are not banned, excluding the system account (the same order as the top list): the top-place rewards by rank, then for every other participant the highest milestone reached. One award per participant. Ties go to whoever reached the total first, then to whoever joined first.

**Awards and delivery (shell)**

- **FR-032**: An award MUST record the event, the participant, a copy of the reward (title, cap and its criterion), the status, the choice, the rejection or annulment reason, and the delivery time.
- **FR-033**: Award status MUST move only along these transitions; anything else MUST be refused:
  - awaiting choice → chosen; chosen → chosen (change during claiming)
  - chosen → delivered
  - chosen → rejected (during claiming) → chosen (re-pick, during claiming)
  - any non-final status → forfeited, by the admin only, with a reason

  A rejection is not a forfeit. A re-pick clears the award's rejection reason; the rejection notification keeps its own copy. An award never moves to another participant. Delivered and forfeited are final.
- **FR-035**: A game MUST be choosable, changeable and, after a rejection, re-pickable during claiming only.
- **FR-036**: A choice MUST be a link to a Steam store game page. The system MUST parse it into the game's store ID and canonical link and MUST NOT fetch anything from Steam or from the address the user typed.
- **FR-037**: A cap means the game's price on Steam in EUR at gifting time, sale discounts included. The system MUST NOT check prices; the admin checks by hand and rejects a game over the cap.
- **FR-038**: A job MUST NOT change an award after creating it. At `claim_ends_at` every non-final award stays as it is until the admin acts, and the page stays read-only until then.
- **FR-039**: Award fixing MUST give the same result if run more than once, and the phase checks MUST NOT depend on it having run.
- **FR-040**: There MUST be no cash-out, purchase of points, paid plays, or transfer of points between users.

**Steam protection**

- **FR-041**: The Steam profile MUST be entered on the event page when joining, and gifts MUST go only to the participant's current profile. The participant MAY change it during the active phase; afterwards only the admin can.
- **FR-042**: A `steamcommunity.com/profiles/<steamID64>` or `/id/<name>` link (after the profile editor's Steam link checks), a bare steamID64 or a bare nickname MUST be accepted. A nickname MUST be resolved to its steamID64 from Steam's public profile, outside any transaction; only the steamID64 is stored. An unknown nickname MUST be refused (400) and an unreachable Steam reported (502). One steamID64 MUST be held by at most one participant per event, enforced by the database, so a nickname and a number of the same account count as one.
- **FR-043**: Users' network addresses MUST NOT be stored.

**Admin**

- **FR-044**: The admin panel MUST let the admin create and edit events, their rules and rewards (through the mechanic's form, not raw JSON) and eligibility.
- **FR-045**: The admin panel MUST show participants with their Steam profile and a link to their awards, and the mechanic's read-only views (for points: scores and plays).
- **FR-046**: The admin panel MUST provide an award queue, highest cap first, showing the game link, the cap and the Steam profile, with a reminder to check the price on Steam, and these actions: deliver, reject with a reason, annul with a reason, change the participant's Steam profile.
- **FR-047**: «Подарено», «Аннулировать» and «Сменить профиль Steam» MUST work at any time after awards are fixed, in claiming and delivering. «Отклонить» MUST work only during claiming.

**Notifications**

- **FR-050**: Users MUST get on-site notifications when an award is created, when a choice is rejected (with the reason), when an award is delivered, and when the admin annuls it (with the reason). Notifications follow the site's 14-day retention. A notification refers to its award through `payload`; one whose award cannot be loaded still renders without the event part, and one whose event is hidden renders without a link.
- **FR-051**: Event notifications MUST be sent by the system account «🛡️ Администрация», a real user row that cannot log in and is excluded from every user list and search. The emoji in its name marks it as official: a username cannot contain one, so no one can register a look-alike.

**Abuse limits, language, data**

- **FR-054**: Event writes (join, link change, play, choice) MUST be rate-limited at least as strictly as shout creation: at most 100 writes per 10 minutes per user.
- **FR-055**: All user-visible text MUST be in Russian with correct plurals (очко/очка/очков, попытка/попытки/попыток).
- **FR-056**: No event, participant, play or award record MUST ever be hard-deleted. Banned users are kept.

**First event (seeded)**

- **FR-057**: A migration MUST seed the first event as a draft with no dates:
  - slug `winter-sale-2026`, the winter sale title, mechanic `points`, front end `winter-wheel`
  - allowance 3 per day; outcomes +3 (29.1%), +5 (25%), +10 (18%), +15 (12%), +20 (8%), +30 (5%), +60 (2%), «Джекпот» +300 (0.7%), «Суперджекпот» +600 (0.2%). About 40 points a day, as with one larger spin, so the thresholds below stay; the jackpots stay large so the top tier remains reachable by luck
  - rewards: 300 → game up to 5 €; 500 → up to 15 €; 1100 → up to 30 €; place 1 → up to 100 €
  - top list 10
  - eligibility: «Зарегистрирован до» switched on with no value, at least 1 shout
- **FR-058**: The wheel front end MUST draw equal slices whatever the weights (the chances are the server's weights, and the page does not show them), in a random order (once per page load; display only, the server's outcome index still decides) with at least 3 other slices between any two jackpots, every label inside its slice at one size and jackpots in Christmas red. The hub shows today's spins left; the wait for the next one is a line under the button. The spin MUST start on press and settle on the server's result. The page MUST state «мы никогда не просим пароль или оплату». It does not name a gifting profile: gifts come from the admin's own account, which is not stored.

*(Removed, numbers not reused: FR-019, FR-020, FR-031, FR-034, FR-048, FR-049, FR-052, FR-053.)*

### Key Entities

- **Event** (shell): title, slug, mechanic, front end, three dates, the mechanic's rules (`game_config`), eligibility, and the award-fixing marker.
- **Participant** (shell): one user in one event, with their steamID64 and join time.
- **Award** (shell): one reward won by one participant: a copy of the reward, status, choice, reason, delivery time.
- **Points score** (points mechanic): a participant's points and when they reached them.
- **Points play** (points mechanic): one recorded play: its day, idempotency key, outcome and points. Append-only.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: An admin can create and configure a new points event with outcomes and rewards entirely in the admin panel in under 15 minutes, with no code change.
- **SC-002**: A new front end for the points mechanic can be added with no server change beyond adding its name to the list.
- **SC-003**: No participant ever records more plays in a day than the event allows, and no play is recorded after the active phase ends; verified by an audit query after each event.
- **SC-005**: No award is ever forfeited automatically, and every rejection and annulment carries a reason.
- **SC-006**: No gift goes to a Steam profile other than the one the participant entered or the admin set.
- **SC-007**: The server answers a play within 5 seconds (measured at the API, excluding the front end's animation), with tens of participants playing.
- **SC-008**: The admin can process one queued award (check, gift, mark delivered) in under 2 minutes of panel time.

*(SC-004 removed with prize stock.)*

## Assumptions

- The first event is a winter sale shown as a wheel. The admin sets its dates.
- Gifts are sent by hand from the admin's NL Steam account; Steam offers no interface to automate gifting.
- Users without a PC contact the administration; handled case by case.
- The existing notification system, rate limiter, Steam link validation and admin panel are reused.
- Tens of participants per event, one admin, rare events.

## Out of Scope

- Other mechanics (quiz, bingo, bets) and anything that does not fit the shell (Secret Santa, gift or key exchanges). They will be separate work.
- Other ways to earn rewards (instant prizes, a shop, raffles), prize stock and rewards other than Steam games.
- Themes, banners and header entries as settings; front ends other than the wheel.
- A full leaderboard page, live win tickers, jackpot toasts, a participation history page.
- Email copies of notifications, an audit log, admin alerts and digests.
- Disqualifying, recalculating winners, withdrawing, a manual profile check, choosing a game during the event.
- Any automatic Steam price or game-name lookup (at choice, in the queue, or at delivery). The admin checks by hand.
- Cancelling, a publish step or status, an announcement or registration phase.
- Per-event time zones or currencies; short paths; mechanic versions.
- `/id/<name>` Steam links (would need a Steam API key).

## Technical design

The design lives in [plan.md](./plan.md), [data-model.md](./data-model.md) and [contracts/](./contracts/). [technical-constraints.md](./technical-constraints.md) and [research.md](./research.md) are the original input and kept as history; where they differ, this spec and the design documents win.
