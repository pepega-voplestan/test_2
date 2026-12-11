# Contract: Campaigns REST API (user-facing)

Mounted under `/api/v1` from `api/src/routes/campaigns.js`. Every endpoint requires a session (`requireAuth`) and returns **401** to guests, because campaigns are hidden from logged-out visitors (FR-008). Request bodies are validated with Zod in `api/src/helpers/validation.js` (§IV). Errors use the existing shape, `{ error: "<Russian message>", code?: "<machine code>" }`. An unknown slug returns **404** `not_found`.

**Shared campaign data** (identical for every user) is split from **personal state** (only what this user's page needs), following the review of 2026-12-02.

## Shared

### GET `/api/v1/campaigns/current`

The campaign the site shows: one that is upcoming within 14 days, running, or closed less than 14 days ago (read-only). Returns `{ "campaign": null }` when there is none, and the web hides the header link.

### GET `/api/v1/campaigns/:slug`

```jsonc
{
  "campaign": {
    "slug": "winter-2026",
    "mechanic": "wheel",
    "phase": "before" | "playing" | "locked" | "closed",
    "playStartsAt": "2026-12-16T21:00:00.000Z", "playEndsAt": "…", "lockAt": "…",
    "choiceDeadlineAt": "…", "repickDeadlineAt": "…", "saleEndsAt": "…",
    "giftingSteamUrl": "https://steamcommunity.com/id/…",
    "outcomes": [ { "position": 0, "label": "+10", "points": 10, "chancePercent": 29.1, "isJackpot": false }, … ],
    "tiers": [ { "threshold": 300, "capEur": 5, "label": "Игра из списка желаемого до 5 €" }, … ],
    "grandPrizeCapEur": 100
  }
}
```

`chancePercent` is sent because the wheel draws each slice at its real size. Hiding the odds would mean drawing equal slices that misstate the chances. Fairness never depends on secrecy: the server picks every result. Raw weights are never sent.

### GET `/api/v1/campaigns/:slug/leaderboard`

`{ "leaderboard": [ { "rank": 1, "username": "…", "points": 910 }, … ] }`: at most 10 entries, banned users excluded, cached for up to 30 s.

## Personal

### GET `/api/v1/campaigns/:slug/me`

```jsonc
{
  "eligibility": { "eligible": true } | { "eligible": false, "reason": "registered_after_cutoff" | "no_shout_before_cutoff" | "banned" | "no_steam_link" | "steam_account_taken" },
  "points": 420,
  "playedToday": true,
  "nextPlayAt": "2026-12-20T21:00:00.000Z" | null,
  "currentTier": { "threshold": 300, "capEur": 5 } | null,
  "nextTier": { "threshold": 500, "pointsAway": 80 } | null,
  "rank": 7 | null,
  "steamUrl": "https://steamcommunity.com/profiles/…" | null,
  "pendingSteamChange": false,
  "claim": null | { "status": "open" | "locked" | "sent_back" | "delivered" | "forfeited", "isGrandPrize": false, "tierCapEur": 5, "steamAppUrl": "…" | null, "reason": "…" | null, "canEditGame": true }
}
```

There is no per-play history; the total is enough for the page. Plays stay in the database for the admin and for disputes.

### POST `/api/v1/campaigns/:slug/play`

There is no body. The server picks the outcome with `crypto.randomInt` over integer weights and commits before replying. Rate-limited per user (`perUserKey`).

**200**: `{ "outcomePosition": 3, "points": 50, "label": "+50", "isJackpot": false, "total": 470, "unlockedTier": { "threshold": 300, "capEur": 5 } | null, "nextPlayAt": "…" | null }`

| Status | code | When |
|---|---|---|
| 403 | `not_eligible` + `reason` | Any eligibility rule fails |
| 403 | `steam_account_taken` | First play, and the resolved steamID64 already participates |
| 409 | `already_played` | Already played this Moscow day (includes `nextPlayAt`) |
| 423 | `window_closed` | Outside the play window, or the campaign's mechanic is not supported |

**Side effect**: a jackpot sends the SSE broadcast `campaign_jackpot` `{ username, points, label }` and an admin alert. No IP address is read or stored.

### PUT `/api/v1/campaigns/:slug/claim`

The body is `{ "steamAppUrl": "https://store.steampowered.com/app/1145360/Hades/" }`. The URL is canonicalised and never fetched. The response is `{ "claim": … }`, with the same shape as in `/me`.

| Status | code | When |
|---|---|---|
| 400 | `invalid_store_url` | The URL is not an https `store.steampowered.com/app/<id>` page |
| 403 | `not_eligible` | The user is ineligible or banned |
| 409 | `no_tier` | The user has fewer than 300 points and no claim |
| 423 | `deadline_passed` | Creating a claim or editing an `open` one after the lock; `locked` after the choice deadline; `sent_back` after the re-pick deadline; or a final status |

## Notifications (existing `GET /api/v1/notifications`)

There are three new types, all with `actor: null`:
- `campaign_claim_delivered` and `campaign_claim_sent_back`: from admin actions, pushed live.
- `campaign_claim_pick_game`: created by the lock step, and seen on the next fetch.

## Socials hook

For a participant in a campaign that hasn't closed, changing or removing the `steam` social creates a pending `SteamLinkChangeRequest`, sends an admin alert, and emails the owner. The gift target stays the snapshot until the admin approves.
