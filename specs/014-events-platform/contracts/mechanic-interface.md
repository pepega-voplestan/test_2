# Contract: the shell–mechanic interface

**Feature**: `014-events-platform` | **Spec**: [../spec.md](../spec.md) (FR-002) | **Data model**: [../data-model.md](../data-model.md)

The shell is everything every event shares (events, participants, awards, phases, eligibility, delivery, notifications, the page frame). A mechanic is how a participant earns a reward. This contract is the whole boundary between them. `points` is the only mechanic.

## Where a mechanic lives

- API: `api/src/events/mechanics/<name>/` (`index.js` exports the module below), registered in `api/src/events/mechanics/index.js` and in the `event_mechanic` enum.
- Tables: `event_<name>_*`, read and written only by that module.
- Workers: `workers/src/mechanics/<name>.ts`, a TS copy of `computeAwards` only, pinned to the API version by `contracts/<name>-awards-cases.json`.
- Web: `web/events/mechanics/<name>/`: its default page, its sections and its page-state types.
- Front ends: entries in `FRONTENDS` naming this mechanic, and matching entries in the web registry.

## The module (API)

| Export | Called by | Contract |
|---|---|---|
| `title` | admin | Russian name for the mechanic select |
| `configSchema` | every save, readiness | Zod schema of the whole `game_config`. Its `rewards` entries extend the shell's `rewardBaseSchema` (`title`, `cap_minor`) |
| `editableAfterStart` | «Настроить» | `game_config` keys that stay editable after the start (points: `["top_list_size"]`) |
| `adminForm` | «Настроить» | Descriptor the editor draws (sections, fields, row tables); no raw JSON |
| `adminResources(components)` | admin setup | Read-only AdminJS resources over its tables (points: «Очки», «Ходы») |
| `onJoin(tx, { event, participant, dbNow })` | shell `join`, inside the join transaction | Creates the mechanic's per-participant rows (points: the score row) |
| `router` | `routes/events.js` | Express router mounted at `/events/:slug/`. Its handlers wrap writes in the shell's `withPlayTx` |
| `publicView(event)` | page state | The mechanic's part for everyone (points: outcomes, allowance, milestones, top-place rewards) |
| `pageState(event, participant, viewer)` | page state | The mechanic's part for this user (points: `me`, `top`) |
| `computeAwards(tx, event)` | API tests; mirrored by the worker | `[{ user_id, reward }]`, at most one per participant, over participants who are not banned, excluding the system account |

Anything else a mechanic needs stays inside its folder.

## What the shell provides

- **`withPlayTx(event, userId, { replay }, fn)`**: one transaction that takes the event-fix lock (shared) and the participant lock, reads the DB clock and period key, runs `replay(tx)` (the mechanic's idempotency lookup; a hit returns it whatever the phase), then requires phase `active`, an existing participant and eligibility, then runs `fn(tx, { participant, dbNow, periodKey, nextPeriodStart })`. Keeps the hard stop, lock order and eligibility in one place.
- **`rewardBaseSchema`**, the award snapshot, choice, delivery, transitions and notifications.
- **Award fixing**: the worker locks the event (exclusive), calls the mechanic's `computeAwards`, creates the awards with the reward copied, sends the notifications and sets `awards_fixed_at`.

## Page state

`GET /events/:slug` returns the shell fields plus `game`:

```jsonc
{
  "event": { "slug", "title", "description", "mechanic", "frontend", "phase", "dates": { ... }, "view": <publicView> },
  "eligibility": { "eligible", "reasons" },
  "me": null | { "steam_url" },
  "awards": [ ... ],
  "game": <pageState>,
  "gifting_profile_url",
  "server_now"
}
```

Web types are a union over `event.mechanic`.
