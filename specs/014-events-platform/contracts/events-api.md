# Contract: Events API

**Feature**: `014-events-platform` | **Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md) | **Mechanic interface**: [mechanic-interface.md](./mechanic-interface.md)

## Conventions

- **Base path and auth**: every route is under `/api/v1` and uses session auth. A guest gets `401 { error: "Unauthorized" }` from the existing `requireAuth` (FR-010); the web shows the login prompt instead.
- **Validation**: bodies are validated with Zod. A failure answers `400 { error, field? }` in Russian.
- **Server time**: every success response carries `server_now` (ISO 8601), used by the client only for countdowns.
- **Unknown or invisible event**: an unknown slug, or an event in `draft` or `hidden` (`delivering` is visible), answers `404 { error: "Событие не найдено" }`.
- **Wrong phase**: a visible event in a phase the route does not allow answers `410 { error, phase }`.
- **Rate limiting**: `POST` and `PUT` routes go through `eventLimiter` (`429`, Russian message).
- **Bare path**: `GET /api/v1/events` is the SSE stream, not part of this contract. Event routes are mounted after it, under `/events/:slug…`.

## Shell routes

### Steam profile link (join and change)

The same validation for the user's join and change and the admin's «Сменить профиль Steam»:
1. A bare steamID64 (`7656119` + 10 digits) is the `steam_id`; a bare nickname (`[A-Za-z0-9_-]{2,32}`) is a `vanity`.
2. Anything else goes through the profile editor's Steam checks (`validateSocialUrl("steam", …)`, `normalizeSocialUrl`); a `/profiles/<steamID64>` path gives the `steam_id`, an `/id/<nickname>` path the `vanity`. Otherwise `400 { error: "Вставьте ссылку на профиль Steam, ник из неё (steamcommunity.com/id/ник) или SteamID64 (7656119…)", field: "steam_url" }`.
3. A `vanity` is resolved before the transaction: with `STEAM_API_KEY` set, first by Steam's Web API `ISteamUser/ResolveVanityURL/v1` (`success: 1` → `steamid`; `success: 42` → unknown nickname, final; any other failure, e.g. a bad key or an outage, falls through); then from `https://steamcommunity.com/id/<vanity>/?xml=1` (`<steamID64>`; no key; a timeout, network error, 429 or 5xx is tried once more after 0.7 s). Each request has a 5 s timeout. Unknown nickname: `400 { error: "Профиль Steam с таким ником не найден — проверьте ссылку", field: "steam_url" }`; Steam unreachable: `503 { error: "Steam не ответил. Попробуйте ещё раз или вставьте ссылку вида steamcommunity.com/profiles/7656119…", field: "steam_url" }` — 503, not 502, because Cloudflare in front of the site replaces an origin 502 with its own page.
4. A `steam_id` already in the event (P2002): `409 { error: "Этот профиль Steam уже участвует" }`.

### GET /events/:slug

The page state for the caller. Visible phases: `active`, `claiming`, `delivering` (read-only: every award has `can_choose: false`).

```jsonc
{
  "event": {
    "slug", "title", "description", "mechanic", "frontend",
    "phase",                                              // "active" | "claiming" | "delivering"
    "dates": { "starts_at", "ends_at", "claim_ends_at" },
    "view": <mechanic.publicView>
  },
  "eligibility": { "eligible": true, "reasons": [] },     // Russian reasons (FR-016)
  "me": null | { "steam_url" },                           // null until the user joins
  "awards": [ {
    "id", "status",
    "reward": { "title", "cap_minor", "min_points"?, "top_rank"? },
    "currency": "EUR",
    "choice", "reason", "delivered_at",
    "can_choose": true                                    // see "Choosing" below
  } ],
  "game": <mechanic.pageState>,
  "server_now"
}
```

### POST /events/:slug/join

- **Phase**: `active`. **Body**: `{ steam_url }`.
- Creates the participant and, in the same transaction, the mechanic's rows (`onJoin`).
- **Refusals**: `409 «Вы уже участвуете»`; `403 { error, reasons }` (not eligible); the link checks above.
- **Success**: `201 { me, game, server_now }`.

### PUT /events/:slug/steam-profile

- **Phase**: `active`. **Body**: `{ steam_url }`.
- **Refusals**: `404` when not joined; the link checks above.
- **Success**: `200 { me, server_now }`.

### PUT /events/:slug/awards/:id/choice

**Choosing**: `can_choose` is true for `pending_choice`, `chosen` and `rejected` while `claiming`.

- **Phase**: `claiming`.
- **Body**: `{ app_url }`.
- The link is parsed into `{ app_id, app_url }`; nothing is fetched and no price is checked (the admin checks by hand).
- **Refusals**: `400 «Нужна ссылка на страницу игры в магазине Steam»`; `409 «Изменить выбор уже нельзя»`; `404` for someone else's award; `403 { error, reasons }` when banned (the only eligibility condition re-checked at choice, FR-016).
- **Success**: `200 { award, server_now }`; the award becomes `chosen`.

## Points mechanic routes

Mounted by the points module under `/events/:slug/`.

### POST /events/:slug/act

One spin, inside the shell's `withPlayTx`:
1. event-fix lock (shared), participant lock
2. DB clock and period key
3. idempotency lookup: a hit returns the stored spin with `replayed: true`, whatever the phase
4. phase `active` (else `410`), participant (`403 «Сначала укажите профиль Steam»`), eligibility (`403 { error, reasons }`)
5. allowance: `429 { error: "Следующая попытка через …", next_play_at }` when used up

- **Body**: `{ idempotency_key: uuid }`.
- **Success**:

```jsonc
{
  "result": { "outcome_index", "label", "points", "jackpot" },   // label and jackpot from the frozen rules
  "replayed": false,
  "game": <pageState>,
  "server_now"
}
```

### Points `view` and `game`

```jsonc
"view": {
  "outcomes": [ { "label", "points", "weight", "jackpot" } ],
  "allowance": { "per_period", "period" },
  "milestones": [ { "min_points", "title", "cap_minor" } ],
  "top_rewards": [ { "top_rank", "title", "cap_minor" } ],
  "top_list_size": 10,        // 0 = the top list is hidden (game.top is then [])
  "currency": "EUR"
},
"game": {
  "me": null | {
    "points", "place",
    "next_milestone": null | { "min_points", "remaining" },
    "plays_left", "next_play_at"               // next_play_at null while plays are left
  },
  "top": [ { "place", "username", "points" } ] // length ≤ top_list_size; [] when 0
}
```

`place`, `top` and award fixing use the same ranking order (data model).

## Notification DTO addition (`GET /notifications` and SSE)

For `event_award_*` types, the DTO builder batch-loads the awards named in `payload.event_award_id` and adds:

```jsonc
{ "event": { "title", "path": "/<slug>" | null, "reward_title", "reason": null | "...", "can_choose" } }
```

- `path`: null once the event is hidden (still set while `delivering`); the dropdown then renders the item without a link.
- `reward_title`: `award.reward.title`.
- `reason`: from the notification's own `payload` when present, else the award's.
- `can_choose`: the award's `can_choose` now.
- An award that cannot be loaded: no `event` part; the notification still renders.

`actor` is the system account «Администрация».
