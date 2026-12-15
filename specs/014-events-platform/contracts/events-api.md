# Contract: Events API

**Feature**: `014-events-platform` | **Spec**: [../spec.md](../spec.md) | **Data model**: [../data-model.md](../data-model.md)

## Conventions

- **Base path and auth**: every route is under `/api/v1` and uses session auth.
- **Guests**: every route answers `401 { error: "Unauthorized" }` to a guest, from the existing `requireAuth` middleware unchanged (FR-010). The web client never shows this text; it shows the login prompt.
- **Validation**: request bodies are validated with Zod (`helpers/validation.js`). A failure answers `400 { error, field? }`, with Russian text.
- **Server time**: every success response carries `server_now` (ISO 8601). The client uses it only for visuals.
- **Wrong phase**: the request is refused with `410 { error, phase }`, where `phase` is `active` or `claiming`. The phases that are never visible, `draft` and `hidden`, answer `404` instead.
- **Unknown event**: an unknown slug, or an event in `draft` or `hidden`, answers `404 { error: "Событие не найдено" }`. The web client renders a «Не найдено» page with a link to the feed for it, at both `/events/:slug` and `/:slug`.
- **Rate limiting**: `POST` and `PUT` routes go through `eventLimiter`, which answers `429` with a Russian message.
- **Bare path**: `GET /api/v1/events` is the SSE stream and is not part of this contract.
- **Addresses**: the slug is the only address. The web route `/:slug` calls `GET /events/:slug` directly; there is no separate path-resolving endpoint.

## Steam profile link (join and change)

The same validation everywhere a link is accepted (join, user change, admin «Сменить профиль Steam»):
1. The generic Steam profile validation used by the profile editor: `validateSocialUrl("steam", …)` and `normalizeSocialUrl` in `api/src/helpers/socials.js`.
2. The path must match `^/profiles/(7656119\d{10})/?$`. The captured steamID64 becomes `steam_id`.
3. A `/id/<name>` link answers `400 { error: "Нужна ссылка вида steamcommunity.com/profiles/7656119… — её видно в адресной строке, если в настройках Steam скрыт пользовательский адрес, или на steamid.io", field: "steam_url" }`.
4. A `steam_id` already held by another participant of the event (unique violation, P2002) answers `409 { error: "Этот профиль Steam уже участвует" }`.

## GET /events/:slug

Returns the event page state for the caller.

```jsonc
{
  "event": {
    "slug", "title", "description", "mechanic", "frontend",   // frontend: null | "winter-wheel"
    "phase",                                                   // "active" | "claiming"
    "dates": { "starts_at", "ends_at", "claim_ends_at" },
    "view": {                      // mechanic.publicView — points:
      "outcomes": [ { "label", "points", "weight", "jackpot" } ],
      "allowance": { "per_period", "period" },
      "milestones": [ { "threshold", "prize_title", "cap_minor", "currency" } ],
      "top_prizes": [ { "rank", "prize_title", "cap_minor", "currency" } ]
    }
  },
  "eligibility": { "eligible": true, "reasons": [] },   // reasons: Russian strings (FR-016)
  "me": null | {                                        // null until the user joins
    "steam_url",
    "points", "place",
    "next_milestone": null | { "threshold", "remaining" },
    "actions_left", "next_action_at"                    // ISO, null while actions are left
  },
  "top": [ { "place", "username", "points" } ],         // length ≤ top_list_size; [] when it is 0
  "awards": [ {
    "id", "status", "prize_title", "cap_minor", "currency",
    "is_top_place", "choice", "reason", "delivered_at",
    "can_choose": true                                   // phase is claiming and status is pending_choice | chosen | rejected
  } ],
  "gifting_profile_url": null | "...",                   // FR-058
  "server_now"
}
```

- **Phases**: `active` and `claiming`.
- **Top list**: excludes banned users and the system account.

## POST /events/:slug/join

Joins the event by submitting the Steam profile the gift goes to.

- **Phase gate**: `active`.
- **Body**: `{ steam_url: string }`, validated as above.
- **Refusals**:
  - `409 { error: "Вы уже участвуете" }`: already a participant
  - `403 { error, reasons }`: not eligible
  - `400` / `409`: the link checks above
- **Success**: `201 { me, server_now }`.

## PUT /events/:slug/steam-profile

Changes the caller's Steam profile link.

- **Phase gate**: `active`. After `ends_at` only the admin can change it.
- **Body**: `{ steam_url: string }`, validated as above.
- **Refusals**: `404` when the caller has not joined; the link checks above.
- **Success**: `200 { me, server_now }`. Updates `kind_data` and `steam_id`.

## POST /events/:slug/act

Takes one action.

- **Phase gate**: the route middleware only requires a visible phase. The service decides `active` inside the transaction, in this order:
  1. take the shared `evfix` lock and the participant lock
  2. read `clock_timestamp()` and the period key
  3. look up `idempotency_key`; on a hit, return the stored result with `replayed: true`, whatever the phase now is
  4. check the phase is `active` at that clock reading, otherwise `410 { error, phase }`
- **Body**: `{ idempotency_key: uuid, input: {} }`.
- **Refusals**:
  - `403 { error: "Сначала укажите профиль Steam" }`: the caller has not joined
  - `403 { error, reasons }`: not eligible (banned, eligibility conditions)
  - `429 { error: "Следующая попытка через …", next_action_at }`: the period's allowance is used up
- **Success**: `200`.

```jsonc
{
  "result": { "outcome_index", "label", "points", "jackpot" },
  "replayed": false,            // true when idempotency_key matched an earlier action
  "me": { ...same shape as GET me... },
  "server_now"
}
```

## PUT /events/:slug/awards/:id/choice

Sets or changes an award's game.

- **Allowed when**: the phase is `claiming` and the award is `pending_choice`, `chosen` or `rejected`.
- **Wrong state**: otherwise `410` (wrong phase) or `409 { error: "Изменить выбор уже нельзя" }`.
- **Body**: the prize-kind choice input. For `steam_gift`: `{ app_url: string }`.
- **Refusals**:
  - `400 { error: "Нужна ссылка на страницу игры в магазине Steam" }`: not a valid store URL
  - `422 { error: "Игра стоит X €, лимит — Y €" }`: the price is over the award's prize cap
- **Lookup failure**: the choice is saved with `price_unchecked: true`.
- **Ownership**: an award that belongs to someone else answers `404`.
- **Eligibility**: re-checked as on `act`; an ineligible owner gets `403 { error, reasons }`.
- **Success**: `200 { award, server_now }`. The award becomes `chosen`.

## Notification DTO addition (`GET /notifications`)

The types `event_award_pending | event_award_rejected | event_award_delivered | event_award_forfeited` store `payload: { event_award_id }`. The DTO builder batch-loads those awards and adds:

```jsonc
{ "event": { "title", "path": "/<slug>", "prize_title", "reason": null | "...", "can_claim": true, "game_name": null | "..." } }
```

- `reason`: the rejection reason, or the «Аннулировать» reason, as stored in the notification's `payload` when it was sent (a later re-pick clears the award's own reason).
- `can_claim`: the award can still take a choice now (claiming phase, non-final status).
- `game_name`: the game already on the award, or null.
- A notification whose award cannot be loaded has no `event` part and still renders.

`actor` is the system account «Администрация».
