# Feature Specification: Winter Sale Wheel («Зимнее колесо»)

**Feature Branch**: `013-winter-sale-wheel`

**Created**: 2026-12-02

**Status**: Draft

**Input**: User description: "Winter Sale Wheel — a time-boxed Steam Winter Sale event: a daily spin for points that fill a three-milestone progress bar; each eligible user receives one Steam wishlist game gift at the highest milestone reached, plus a 100 € grand prize for first place, gifted manually by the admin before the sale ends." Source design doc: https://claude.ai/artifact/GcYk4iYy4j7rwYjLkgDf3m (all decisions final).

## User Scenarios & Testing *(mandatory)*

### User Story 1 - Daily spin and progress (Priority: P1)

An eligible, logged-in user opens the wheel page once a day, presses spin, watches the wheel settle on a segment, and sees the points added to a progress bar that shows the three milestones and how far away the next one is.

**Why this priority**: The daily spin is the event. Without it there are no points, no milestones and no reason to return daily, which is the feature's main goal.

**Independent Test**: With an event configured and an eligible user, spin once, confirm the points land on the progress bar and that a second spin the same Moscow day is refused. Delivers the daily-return loop on its own.

**Acceptance Scenarios**:

1. **Given** an eligible user who has not spun today (Moscow date), **When** they press spin, **Then** the wheel settles on the segment the system chose and the segment's points are added to their total.
2. **Given** a user who already spun today, **When** they try again (second click, second tab, parallel request), **Then** no second spin is recorded and they see when the next spin becomes available (00:00 MSK).
3. **Given** a user who closes the tab or cancels while the wheel is turning, **When** they reopen the page, **Then** the spin they started is already recorded with its result and cannot be repeated that day.
4. **Given** a user who missed a day, **When** the next day starts, **Then** they still have exactly one spin; missed spins do not carry over.
5. **Given** any moment of the event, **When** a user opens the wheel page, **Then** each slice's size matches its chance (the two jackpots are visibly thin).
6. **Given** a spin that fails (network or server error), **When** the error occurs, **Then** the wheel stops with a Russian error message and no points are shown that were not recorded.

---

### User Story 2 - Claim a gift and receive it (Priority: P1)

A user who has reached a milestone names the Steam wishlist game they want. After tiers lock, the admin gifts it on Steam and the user is notified.

**Why this priority**: The real gift is the promise of the event. Points without a working claim-and-deliver path are worthless and break trust.

**Independent Test**: Seed a user with 500+ points, enter a Steam store link, run the lock, mark the claim delivered as admin, and confirm the user's claim shows as delivered with a notification.

**Acceptance Scenarios**:

1. **Given** a user whose total first reaches 300 points, **When** the spin result is shown, **Then** the page announces «Вы открыли подарок до 5 €» and offers a field for a Steam store game link.
2. **Given** a user who enters a link that is not a Steam store game page, **When** they submit, **Then** it is rejected with a Russian message and nothing is saved.
3. **Given** a user with a chosen game who crosses the next milestone, **When** the page updates, **Then** the claim shows the higher tier and the user may replace the game with a pricier one.
4. **Given** the lock moment (3 Jan 00:00 MSK), **When** it passes, **Then** every eligible user's tier is fixed at the highest milestone reached and users without a game receive a reminder notification.
5. **Given** a locked claim with a game, **When** the admin marks it delivered, **Then** the user receives an on-site notification and the claim shows as delivered.
6. **Given** a gift that cannot be sent (price above the cap, unavailable in the region, already owned, friend request not accepted), **When** the admin sends the claim back with a reason, **Then** the user is notified with the reason and may pick another game for the same tier until 4 Jan 18:00 MSK.
7. **Given** the game-choice deadline (3 Jan 12:00 MSK) has passed, **When** a user with an open, non-sent-back claim tries to set or change the game, **Then** the change is refused.
8. **Given** the end of the sale (4 Jan 21:00 MSK), **When** it passes, **Then** every claim not yet delivered becomes forfeited and nothing is gifted afterwards.

---

### User Story 3 - Admin gifting queue and approvals (Priority: P1)

The admin works from a dedicated wheel page in the admin panel: a queue of claims to gift, approvals that need a decision, and an overview of the event.

**Why this priority**: Every gift is sent by hand within a ~45-hour window. Without a clear queue and checks the admin cannot deliver on time or catch abuse.

**Independent Test**: With several locked claims at different tiers, open the admin wheel page and confirm claims are ordered highest tier first, each shows the game, its current EUR price against the cap, and the recipient's Steam profile, and that deliver and send-back actions work and are logged.

**Acceptance Scenarios**:

1. **Given** locked claims, **When** the admin opens the queue, **Then** claims are listed highest tier first, each with the game link, the current EUR store price, an over-cap flag when the price exceeds the tier cap, and the recipient's recorded Steam profile.
2. **Given** a claim in the queue, **When** the admin marks it delivered or sends it back with a reason, **Then** the status changes only along allowed transitions and the change is logged with the admin and time.
3. **Given** a claim already delivered, **When** anyone attempts to move it back to an earlier state, **Then** the change is refused.
4. **Given** a 30 € claim or the grand prize, **When** it reaches the queue, **Then** it is marked as requiring the manual Steam-profile check before it can be marked delivered.
5. **Given** the event has started, **When** the admin tries to edit segments, chances, or milestones, **Then** the edit is refused.
6. **Given** the overview, **When** the admin opens it, **Then** it shows players, spins today, users per tier, expected cost so far, and jackpots hit.

---

### User Story 4 - Eligibility and abuse protection (Priority: P1)

Only genuine, pre-existing members can take part, and the outcome cannot be forced, repeated, or redirected to someone else's Steam account.

**Why this priority**: There is no budget cap, so every fake or hijacked account that qualifies is direct cost. Protection is a launch requirement, not a follow-up.

**Independent Test**: Attempt to spin as a guest, a banned user, an account registered on/after 1 Dec 2026, an account with no shout before 1 Dec, and an account without a Steam link; all must be refused with an explanation. Change the Steam link after the first spin and confirm the gift target does not change without admin approval.

**Acceptance Scenarios**:

1. **Given** a logged-out visitor, **When** they visit the wheel URL or call any wheel action, **Then** they are sent to login (page) or refused (action), and no wheel entry appears in the site header.
2. **Given** an account registered on or after 1 Dec 2026, or with no non-deleted shout posted before 1 Dec 2026, or with no Steam profile link, **When** the user opens the wheel page, **Then** they see why they are not eligible and cannot spin.
3. **Given** a user who is banned, **When** they attempt to spin at any time during the event, **Then** the spin is refused; a ban during the event voids their claim while all their rows are kept.
4. **Given** a user's first spin, **When** it is recorded, **Then** their Steam profile link is recorded with it and gifts can only go to that profile.
5. **Given** a user who changes their Steam link during the event, **When** the change is saved, **Then** the gift target stays the recorded profile until the admin approves the change, the admin is alerted, and the account owner is emailed if an email is on file.
6. **Given** two eligible accounts with the same Steam profile, **When** the second tries to claim, **Then** only one claim per Steam profile is allowed across the event.
7. **Given** a user who makes or changes a claim, **When** it is saved, **Then** the account owner is emailed if an email is on file.
8. **Given** accounts that always spin in the same minute, **When** the admin views the approvals list, **Then** they are flagged for review and are never blocked automatically. No IP addresses are stored (GDPR); alt accounts are caught by the registration cutoff, one Steam account per campaign, and the admin's manual review before gifting.
9. **Given** a request to spin outside the spin window (before 17 Dec or after the lock), **When** it arrives, **Then** it is refused.

---

### User Story 5 - Leaderboard, jackpots and grand prize (Priority: P2)

Users see a top-10 points leaderboard; a jackpot is celebrated site-wide; the player with the most points at lock wins any game up to 100 €.

**Why this priority**: Adds competition and excitement and lets players who miss days catch up, but the core gift loop works without it.

**Independent Test**: Seed point totals, confirm the leaderboard shows the top 10 by username and points only, trigger a jackpot spin and confirm logged-in users see a toast, and run the lock to confirm first place is marked as the grand-prize winner with the earliest-reached tie-break.

**Acceptance Scenarios**:

1. **Given** the wheel page, **When** a logged-in user opens it, **Then** they see the top 10 users by points, showing username and points only, excluding banned users.
2. **Given** a spin that lands on «Джекпот» (+500) or «Суперджекпот» (+1000), **When** it is recorded, **Then** all logged-in users see a toast «Игрок {username} сорвал джекпот!» and the admin receives an alert.
3. **Given** the lock moment, **When** tiers are fixed, **Then** the user with the most points is marked «Абсолютный победитель» and their claim becomes "any game up to 100 €" instead of their tier gift.
4. **Given** two or more users tied for the most points at lock, **When** the winner is decided, **Then** the one who reached that total first wins.

---

### User Story 6 - Admin email alerts (Priority: P2)

The admin receives email at admin@vopley.net telling them when to act, with links to the matching admin record.

**Why this priority**: Makes the 3–4 Jan delivery window manageable, but the admin can still work from the queue without it.

**Independent Test**: Trigger each alert condition and the scheduled moments in a test environment and confirm each email arrives with the «[Колесо]» subject prefix and a working link; make the email service fail and confirm spins and claims still succeed.

**Acceptance Scenarios**:

1. **Given** a Steam-link change request, a jackpot or super-jackpot, a newly flagged cluster, or a failure of the lock or close step, **When** it happens, **Then** an email is sent at once.
2. **Given** 3–4 Jan, **When** a user picks another game after a send-back, **Then** an email is sent at once.
3. **Given** each day from 17 Dec to 2 Jan, **When** it is 10:00 MSK, **Then** a digest is sent with players, spins, users per tier, current leader and expected cost.
4. **Given** 3 Jan 00:05, 3 Jan 12:05 and 4 Jan 18:00 MSK, **When** each moment passes, **Then** the matching summary is sent (tiers locked with counts and no-game count; deadline passed with gifts to send and total €; three hours left with unsent count).
5. **Given** the email service is unavailable, **When** an alert fails, **Then** the failure is logged and no spin, claim or admin action is blocked or retried in a loop.

---

### Edge Cases

- A spin started at 23:59:59 MSK and completed after midnight counts for the day the system recorded it; the next day's spin is still available.
- The lock moment arrives while a user's spin is in progress: the spin either completes inside the window or is refused; it is never half-recorded.
- A user reaches a milestone on the last spin day and never enters a game: they receive the lock reminder; after 3 Jan 12:00 the claim cannot be filled and is forfeited at sale end.
- A user is banned after reaching a tier: the claim counts as void while the ban lasts; if unbanned before the lock, eligibility and the claim are restored with their points (rows were never removed).
- The grand-prize winner fails the manual Steam check or is banned: the next-ranked eligible user becomes the winner [assumption, see Assumptions].
- The chosen game's price rises above the cap between choice and gifting: the admin sends it back with a reason and the user picks again before 4 Jan 18:00.
- A user declines the Steam gift or the friend request: Steam returns the gift to the giver and the claim is forfeited at sale end unless resolved earlier.
- The scheduled lock or close step runs twice: the second run changes nothing.
- A user without an email on file: they receive on-site notifications only.
- An eligible user has fewer than 300 points at lock: no claim and no gift.

## Requirements *(mandatory)*

### Functional Requirements

**Event window and timing**

- **FR-001**: All event dates MUST be evaluated in Moscow time (UTC+3) by the system's clock, never by a time sent from the user's device.
- **FR-002**: Spinning MUST be possible only from 17 Dec 2026 00:00 to 2 Jan 2027 23:59:59 MSK (17 spin days).
- **FR-003**: Each eligible user MUST get exactly one spin per Moscow calendar day; unused spins MUST NOT carry over; the one-per-day rule MUST hold under double clicks, multiple tabs and parallel requests.
- **FR-004**: Tiers MUST lock at 3 Jan 2027 00:00 MSK; the game-choice deadline MUST be 3 Jan 12:00 MSK; re-picks after a send-back MUST be allowed until 4 Jan 18:00 MSK; claims not delivered by 4 Jan 21:00 MSK MUST become forfeited.

**Eligibility and visibility**

- **FR-005**: A user MUST be eligible only if registered before 1 Dec 2026, has at least one non-deleted shout posted before 1 Dec 2026, is not banned, and has a Steam profile link on their profile.
- **FR-006**: Eligibility, including the qualifying-shout rule, MUST be re-checked on every spin, every claim action and every load of the wheel page; a banned user MUST NOT be able to spin, and a user who loses eligibility MUST see why (FR-009).
- **FR-007**: A ban during the event MUST void the user's claim without removing any of their records.
- **FR-008**: The wheel MUST be invisible to logged-out visitors: no header entry, the page requires login, and every wheel action refuses unauthenticated callers.
- **FR-009**: Ineligible logged-in users MUST see a Russian explanation of which condition they do not meet.

**Wheel and points**

- **FR-010**: The system alone MUST decide each spin's result using a cryptographically secure random source; segment chances MUST NOT be exposed in a way that lets a client influence the result.
- **FR-011**: A spin's result MUST be recorded before it is shown to the user, so cancelling, closing or retrying cannot produce a different result.
- **FR-012**: The wheel MUST have these segments and chances: +10 (29.1%), +20 (25%), +30 (18%), +50 (12%), +75 (8%), +100 (5%), +200 (2%), «Джекпот» +500 (0.7%), «Суперджекпот» +1000 (0.2%); there MUST be no zero segment.
- **FR-013**: Wheel slices MUST be drawn in proportion to their chance, so jackpot slices are visibly thin. (A separate odds table on the page was dropped by product decision on 2026-12-02; the chances stay in the API response and in this spec.)
- **FR-014**: A user's points MUST equal the sum of their recorded spins; points MUST never decrease and no action MUST be able to edit them directly.
- **FR-015**: Each user MUST see their total points; a per-spin history is not shown (the plays stay recorded for the admin and for disputes).
- **FR-016**: The spin animation MUST start on press and settle on the system's result; on failure it MUST stop with a Russian error message.

**Milestones, claims and prizes**

- **FR-017**: Milestones MUST be 300 points (game up to 5 €), 500 points (up to 15 €) and 1,100 points (up to 30 €); a progress bar MUST show all three and the distance to the next.
- **FR-018**: Each user MUST receive at most one gift, at the highest milestone reached; lower tiers MUST NOT also be awarded.
- **FR-019**: At lock, the user with the most points MUST receive any game up to 100 € instead of their tier gift; ties MUST go to whoever reached that total first.
- **FR-020**: Users who have reached a milestone MUST be able to name one Steam store game (link to a Steam store game page only) and change it until the deadline; reaching a higher milestone MUST upgrade the claim.
- **FR-021**: A price cap MUST mean the game's price on the admin's EUR Steam store page at gifting time, sale discounts included; value left under the cap MUST NOT carry over.
- **FR-022**: Stored claim statuses MUST move only along these transitions: open → locked → delivered; locked → sent back → locked (the user picks again); open, locked or sent back → forfeited at sale end. Delivered and forfeited MUST be final. "Game chosen" means a locked claim with a game set. "Void" means the owner is banned: it is derived from the ban, not stored, so an unban before sale end restores the claim.
- **FR-023**: There MUST be no stock limit per tier and no overall budget cap.
- **FR-024**: Rewards MUST be Steam game gifts only; there MUST be no wallet top-ups, cash-out, purchase of points, paid spins, or transfer of points between users.

**Steam profile protection**

- **FR-025**: The user's Steam profile link MUST be recorded at their first spin, and gifts MUST go only to the recorded profile.
- **FR-026**: Changing the Steam link during the event MUST NOT change the gift target until the admin approves the change.
- **FR-027**: Each Steam profile MUST hold at most one claim across the event.
- **FR-028**: The account owner MUST be emailed (if an email is on file) when a claim is made or changed and when their Steam link changes.

**Leaderboard and announcements**

- **FR-029**: The wheel page MUST show a top-10 leaderboard by points, with username and points only, excluding banned users; it MAY lag live totals by up to about 30 seconds.
- **FR-030**: A jackpot or super-jackpot MUST show a site-wide toast «Игрок {username} сорвал джекпот!» to logged-in users.
- **FR-031**: The wheel page MUST name the official gifting Steam profile and state «мы никогда не просим пароль или оплату».

**Admin**

- **FR-032**: The admin panel MUST provide a wheel page with: a gifting queue (highest tier first) showing game link, current EUR price with an over-cap flag, and the recorded Steam profile link; deliver and send-back (with reason) actions; an approvals list (Steam-link changes, manual checks, flagged clusters); and an overview (players, spins today, users per tier, expected cost, jackpots hit).
- **FR-033**: The EUR price lookup MUST identify the game by its store ID and MUST NOT fetch the address the user typed.
- **FR-034**: Every 30 € claim and the grand prize MUST require a recorded manual Steam-profile check (the admin confirms the recorded Steam profile looks genuine and records a short note) before they can be marked delivered.
- **FR-035**: Segments, chances and milestones MUST be editable before the event starts and read-only from the start.
- **FR-036**: Every admin change to event settings and every claim status change MUST be logged with the admin and the time.
- **FR-037**: The system MUST NOT store users' network addresses. It MUST flag accounts that consistently spin in the same minute; flags MUST NOT block anyone automatically.
- **FR-038**: Spin and claim actions MUST be rate-limited at least as strictly as shout creation.

**Notifications and email**

- **FR-039**: Users MUST receive on-site notifications when their claim is delivered, when it is sent back (with reason), and at lock if they have no game chosen; these follow the site's existing notification retention.
- **FR-040**: The admin MUST receive email at the configured admin address (admin@vopley.net) with subject prefix «[Колесо]» and a link to the matching admin record: immediately for Steam-link change requests, jackpots, new flagged clusters, and failures of the lock or close steps; immediately on 3–4 Jan for re-picks after a send-back; daily at 10:00 MSK from 17 Dec to 2 Jan (digest); and at 3 Jan 00:05, 3 Jan 12:05 and 4 Jan 18:00 MSK (deadline summaries).
- **FR-041**: An email failure MUST be logged and MUST NOT block or loop-retry any spin, claim or admin action.
- **FR-042**: The lock and close steps MUST produce the same result if run more than once.

**Language and records**

- **FR-043**: All user-visible text MUST be in Russian with correct declensions (e.g. «1 очко», «2 очка», «5 очков»).
- **FR-044**: No event record (spins, claims, logs) MUST ever be hard-deleted.

### Key Entities

- **Wheel event**: one sale event; holds the spin window, lock moment, choice deadline, re-pick deadline, sale end, eligibility cutoff, and whether settings are locked.
- **Wheel segment**: one slice of the wheel; points awarded, chance weight, display label, order on the wheel.
- **Play (spin)**: one user's play on one Moscow day; the outcome hit, points awarded, time, and (on the first play) the recorded Steam profile.
- **Reward tier**: a milestone; points threshold, EUR price cap, Russian label.
- **Claim**: one user's reward for the event; tier (or grand prize), chosen game, recorded Steam profile, status, reasons, manual-check result, who handled it and when.
- **Steam-link change request**: a user's request to change the recorded Steam profile during the event; old and new link, decision, decider.
- **Audit entry**: an admin action on settings or claims; who, what, when.

## Success Criteria *(mandatory)*

### Measurable Outcomes

- **SC-001**: Over the event, at least 40% of eligible participants spin on 12 or more of the 17 days.
- **SC-002**: 100% of claims that have a game chosen by the deadline end as delivered or with a recorded reason (sent back or forfeited, or the owner is banned) by 4 Jan 21:00 MSK; none are gifted after the sale.
- **SC-003**: No user ever records more than one spin per Moscow day, and no spin result differs from what was recorded (verified by an audit of the spin log after the event).
- **SC-004**: No gift is sent to a Steam profile other than the one recorded at the user's first spin or approved by the admin.
- **SC-005**: Measured over the event, a user who spins all 17 days reaches the 5 € tier at least 99% of the time, the 15 € tier about 76% of the time and the 30 € tier about 8% of the time (within simulation tolerance).
- **SC-006**: Total gift spend for 35 participants stays within the expected range (median ~375 €, 95% of simulated events under 430 €).
- **SC-007**: A user can spin and see their result within 5 seconds of pressing spin under normal conditions.
- **SC-008**: The admin can process one queued claim (check, gift, mark delivered) in under 2 minutes of panel time.
- **SC-009**: Zero spins or claims fail because of an email outage.

## Assumptions

- Console-only players: rules state «Если у вас нет ПК и только консоль, а вы что-то выиграли — напишите администрации, решим индивидуально» — handled case by case, no PSN/Xbox tiers.
- The data model is generic ("campaigns" with a `mechanic` and outcome `kind`) so later giveaways can reuse it; only the wheel mechanic and points outcomes exist now.

- The event runs once, for the Steam Winter Sale 2026 (17 Dec 2026 – 4 Jan 2027); the model allows a future event but no second event is in scope.
- Gifts are sent manually from the admin's own EUR-region Steam account; Steam offers no gifting interface to automate this.
- Cross-region gifting (EUR account to RU/KZ accounts) is assumed to work per Steam's reported July 2026 change; this is unconfirmed and MUST be verified by a real test gift before launch (operational task, not a software requirement).
- If the grand-prize winner fails the manual check, is banned, or forfeits, the admin hands the grand prize to the next-ranked eligible user, whose tier gift it replaces. The former winner falls back to their own tier gift, which goes through the normal checks; a banned former winner gets nothing.
- Unbanning a user before the lock restores eligibility and their claim (soft-delete; rows were never removed); unbanning after the lock does not reopen a forfeited claim.
- The "recorded Steam profile" is the profile link on the user's Vopley profile at the moment of their first spin.
- Points totals for ranking ties are compared by the time of the spin that brought the user to that total.
- Expected participation is 20–50 users with a mix of daily, regular and casual players; cost figures come from the design doc's simulations.
- User email is optional on Vopley; email-only messages reach only users with an email on file, and every user also gets on-site notifications.
- The existing email provider, notification system, real-time broadcast channel, rate limiter and admin panel are reused.
- Technical choices recorded in the design doc (data model, endpoints, jobs) inform planning but are not requirements of this spec.
