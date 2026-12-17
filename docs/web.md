# Web Frontend Reference

## Repository Structure (web/)

```
web/
├── components/
│   ├── Header.tsx              # Auth, navigation, theme toggle, search (auth-only), comments-feed toggle, event gift shortcut, notification dropdown; logo hides on mobile while search open
│   ├── AuthModal.tsx           # Login/register/password-reset modal (multi-step, email verification)
│   ├── ShoutFeed.tsx           # Feed: new/popular/announcements tabs, SSE updates; popular has dual sort
│   ├── ShoutInput.tsx          # Composer: gallery (up to 5 images via PendingMediaStrip), emoji/GIF, polls, drag-drop, Ctrl+Enter; spoiler/nsfw require media
│   ├── ShoutCard.tsx           # Shout display: comments, likes, delete, inline edit (60s window with countdown); inline embeds; collapsible pinned shout (eye icon, localStorage); `pinCollapsible={false}` on the shout page (pin always expanded, no collapse control); reply composer mirrors ShoutInput's media handling via useMediaAttachments
│   ├── ShoutPage.tsx           # Single shout detail view (#/shout/:id); always passes pinCollapsible={false}
│   ├── MentionInput.tsx        # contenteditable composer with @mention autocomplete; ref handle: clear/focus/scrollIntoView/insertText/insertMention/wrapSpoiler/populate
│   ├── CommentFeedToggle.tsx   # Header icon (before the gift and the bell) + unseen highlight (icon turns white, no counter) for the live comments sidebar (feature 012)
│   ├── EventShortcut.tsx       # Header gift (inline red/gold present SVG, immediately before the bell): auth-only link to `/winter-sale-2026`, hidden after `SHOW_UNTIL` (end of 10 Jan 2027 MSK); hardcoded, no API call
│   ├── CommentFeedPanel.tsx    # Right sidebar / mobile overlay: compact comment rows, media icon, shout-tag blur, soft-hide, jump-to-comment, left-side scrollbar
│   ├── NotificationDropdown.tsx # Bell + unread badge + hover-to-read list + infinite scroll
│   ├── SearchDropdown.tsx      # Search pill in header: user/shout search via pg_trgm, backdrop close, scroll lock; hidden for guests
│   ├── ProfilePage.tsx         # Profile view/edit + social links
│   ├── ProfileSocials.tsx      # Social icons grid (copy-to-clipboard) + modal editor
│   ├── AvatarUpload.tsx        # Drag-drop avatar upload with preview
│   ├── EmojiPicker.tsx         # 500+ emojis, 13 categories, Russian+English search, sticky headers; GIF tab embeds GifPicker when onSelectGif is passed
│   ├── GifPicker.tsx           # Giphy search/trending + favorites + own uploaded GIFs ("Мои GIF"); tab inside EmojiPicker, both composers
│   ├── PollEditor.tsx          # Poll creation: 2-7 options, multi-select toggle, validation
│   ├── PollBlock.tsx           # Poll display/voting: progress bars, vote counts, optimistic updates
│   ├── GalleryCarousel.tsx     # Published gallery viewer (2+ images): one item at a time, pointer-swipe with finger-tracking drag, looping arrows (hidden on coarse-pointer/touch devices), position indicator; renders null for 0-1 items (single-image path handles that)
│   ├── PendingMediaStrip.tsx   # Composer preview strip for not-yet-uploaded gallery items: 80px tiles, per-item remove (pointer-based tap-vs-scroll gesture detection), click-to-Lightbox
│   └── Lightbox.tsx            # Fullscreen image: drag-dismiss, pinch/scroll zoom, pan, scroll lock
├── context/
│   ├── AuthContext.tsx         # useAuth()
│   ├── ThemeContext.tsx        # useTheme()
│   ├── SSEContext.tsx          # Single shared EventSource (authenticated only); subscribe(event, handler) pattern
│   ├── NotificationsContext.tsx # useNotifications()
│   ├── ContentPreferencesContext.tsx # useContentPreferences()
│   ├── IgnoredUsersContext.tsx # useIgnoredUsers()
│   └── CommentFeedContext.tsx  # useCommentFeed() — live comments sidebar buffer + SSE (feature 012)
├── events/                     # Events platform (feature 014)
│   ├── EventPage.tsx           # Route entry by slug: login prompt for guests; `event.frontend` picks a front end (must draw `event.mechanic`), null → the mechanic's plain page
│   ├── frontends.ts            # Registry front-end name → { mechanic, lazy component } (`winter-wheel` → points); must match api/src/events/frontends.js
│   ├── useEvent.ts             # Page state + server clock offset; act (idempotency key only), join(steamUrl), changeSteamProfile, award choice; refetch on 404/410
│   ├── sections.tsx            # Shell sections: header + phase label, eligibility, SteamProfileSection (join form / link), countdown (`useTick`), awards (cap, chosen game link, «Выбор игры закрыт» when delivering), safety note
│   ├── EventNotFound.tsx       # «Не найдено»
│   └── mechanics/              # index.ts `mechanicPages` (mechanic → plain page)
│       └── points/             # PointsPage («Сделать ход»), sections.tsx (progress, play status and its `usePlayClock` hook — spins left, the wait, the refetch when it is over —, top list, `canPlay`), wheel/ (WheelFrontend, WheelSpinner — SVG, imperative ref; equal slices whatever the weights (the real chances stay server-side and are not shown), in a random display order (`displayOrder`, once per set of outcomes, display only: `settle` maps the server's `outcome_index` to its drawn position and stops at a random point inside it; at least 3 other slices between jackpots all the way round), labels across each slice at one size, regular weight (jackpots «★ +points» in a radial `#wheel-jackpot` gradient from the background's string-light red, `#ca3d3f` at the rim deepening to `#8f2a33` toward the hub); every regular prize its own colour by value rank (`prizeColors`/`PRIZE_COLORS`: soft yellow `#c99a1e` for +3, carrot `#d0702a` for +5 when seeded, then ice blue, teal, indigo, violet, plum, royal blue; cycles past 8), so the shuffle never shows two look-alike slices, icy rim, hub with today's spins left (`center` prop from `usePlayClock`); the wait for the next spin is a line under the button —, slices.ts geometry/landing rotation/`displayOrder`, WinterBackdrop — 16:9 `winter-bg-wide-*` clip + poster on landscape screens (2560 above 1920 px wide), the 4:3 `winter-bg.*` on portrait (`winter-backdrop-tall`); `index.html` `.winter-backdrop` fills the width (`--fit-width` = visible height × `--clip-ratio` × 1.25, so up to a fifth of the clip may sit below the screen) and caps it only on ultrawide windows, fading the sides there —, winterSections)
├── utils/
│   ├── plural.ts               # Russian declension helpers
│   ├── commentFeedPreview.ts   # previewText / hasAttachment for comments feed
│   ├── commentFeedTime.ts      # relative Russian timestamps for comments feed
│   └── renderContent.tsx       # InlineSpoiler + mention/URL render shared by comments feed; `blurred` option blurs everything except @mention links
├── hooks/
│   ├── useRoute.ts             # pushState path routing (old `#/…` URLs redirected); one `event` route for `/events/:slug` and any single segment shaped like a slug (`/winter-sale-2026`)
│   ├── useSSE.ts               # Thin wrapper around SSEContext.subscribe
│   ├── useScrollLock.ts        # Scroll lock utility (used by Lightbox, Header logout dialog, SearchDropdown)
│   ├── useMentionUsers.ts      # Module-level singleton cache for mention list
│   ├── useGifPicker.ts         # Giphy search/trending/favorites/own-GIF state for GifPicker.tsx
│   └── useMediaAttachments.ts  # Shared pending-gallery state for both composers (feature 006): addFiles/addExisting/removeItem/submit/clear, 5-item cap, image/GIF/video exclusivity; upload deferred to submit(), atomic (all-or-nothing mediaIds)
├── tests/
│   ├── setup.ts                # DOM mocks (matchMedia, scrollTo)
│   ├── helpers.tsx             # renderWithProviders()
│   └── unit/                   # effectiveLength, plural, GalleryCarousel, Lightbox, PendingMediaStrip, useMediaAttachments, composerParity, ShoutFeed, ShoutPage, CommentFeed, NotificationDropdown, wheelSlices, wheelFrontend, eventPage, eventFrontends (server/web front-end list drift), …
├── public/                     # favicon.svg, manifest.json, robots.txt, sitemap.xml, social icons (steam.svg, xbox.svg, playstation.svg, epicgames.png, boosty.png, retroachievements.png, battlenet.webp, exophase-com-icon.png, backloggd-icon-filled-256.webp, myshows.png)
├── App.tsx, index.tsx, types.ts, index.html
├── vite.config.ts              # Dev proxy: /api and /media → localhost:3000
└── vitest.config.ts            # jsdom env, @testing-library, 10s test / 15s hook timeout
```

## Frontend Code Conventions

- Functional components, TypeScript strict; source directly under `web/` (no `src/` subdirectory)
- Context hooks: `useAuth()`, `useTheme()`, `useSSEContext()` / `useSSE(listeners)`, `useNotifications()`, `useContentPreferences()`, `useIgnoredUsers()`, `useCommentFeed()`
- `useIgnoredUsers()` provides: `ignoredUserIds`, `isIgnored()`, `addIgnoredUser()`, `removeIgnoredUser()`
- `useCommentFeed()` provides: `panelOpen`, `setPanelOpen`/`togglePanel`, `items`, `hasUnseen`, soft-hide helpers, `hydrateFromFeed`
- Auth flow: 2-step registration (send code → verify); password reset (send code → verify → new password)
- Hash routing via `useRoute.ts`: `#/` (feed), `#/profile/:id`, `#/shout/:id`
- Tailwind via CDN; theme tokens `th-*` classes backed by CSS vars `--th-*`; dark mode via `.dark` on `<html>`
- Fetch with `credentials: "include"`; optimistic UI (likes, delete) with rollback on error
- PascalCase components, camelCase functions/variables; all UI text in Russian with proper declensions
- Context provider order (outermost first): `ThemeProvider → AuthProvider → SSEProvider → ContentPreferencesProvider → IgnoredUsersProvider → CommentFeedProvider → NotificationsProvider`
- `SSEProvider` must wrap `NotificationsProvider`, `CommentFeedProvider`, and any component using `useSSE`/`useSSEContext`; `AuthProvider` must stay an ancestor of `SSEProvider` (it consumes `useAuth`); `CommentFeedProvider` must sit under `IgnoredUsersProvider` (soft-hide); `CommentFeedPanel` must be rendered under `ContentPreferencesProvider` (shout-tag blur reads `showNsfw`/`showPolitics`)
- `SSEProvider` consumes `useAuth()` and opens the `EventSource` **only for an authenticated user** — never while auth is `loading`, never for anonymous visitors. It connects on sign-in and tears the connection down on sign-out (effect keyed on the user id); this mirrors the server-side 401 gate on `/api/v1/events`
- Unused vars prefixed `_`

## Architecture Notes (Frontend)

- SPA with pushState path routing (`useRoute.ts`); nginx falls back to `index.html`, so no server-side route handling is needed. Old `#/…` links are redirected to clean paths.
- **Events (feature 014)**: `/events/:slug` and `/:slug` render `web/events/EventPage.tsx`; a guest gets the login prompt without any request. Pages split into the shell (`events/sections.tsx`) and the mechanic's part (`events/mechanics/<name>/`, reading the `game` block of the page state). `event.frontend` picks a front end from `frontends.ts`: null → the mechanic's plain page (`mechanicPages`; points: «Сделать ход»); an unknown name, or a front end of another mechanic, → «Оформление события не найдено» plus `console.error`, never the plain page. In `delivering` the page is read-only (awards stay visible, choosing is closed). A non-participant sees «Ссылка на ваш профиль Steam, куда дарить подарок» + «Участвовать» (`SteamProfileSection`, errors inline in the `ProfileSocials` style) and no act control; a participant can change the link only while `active`. `useEvent.act()` sends one `crypto.randomUUID()` idempotency key per press (kept on a network error so a retry replays, cleared on a server refusal) and does not update state; the front end calls `settle()` after its animation, so the wheel lands on the server's result before the page shows it. Countdowns use the server clock offset from `server_now`. All copy is Russian with plurals from `utils/plural.ts` (`POINT_FORMS`, `ATTEMPT_FORMS`).
- **@mentions**: serialized as `@[username:userId]` tokens. `MentionInput.tsx` = contenteditable div, `@` opens dropdown of up to 5 matching users (client-side filtered from module-level cached list). `renderContent` in ShoutCard parses tokens → `#/profile/:id` links. User list lazy-fetched on first `@` via `GET /users/mentions`, cached for browser session.
- **Comment quoting**: clicking "Reply" on a comment sets `replyToId` in the POST body. Backend attaches `reply_to` FK (self-referential, SET NULL on delete). `QuoteBlock` in ShoutCard renders quoted snippet with author; click scrolls to original. The quoted comment's author always receives a `reply` notification, independent of @mention logic.
- **Embeds** (`extractEmbeds()` in ShoutCard): auto-detects URLs and renders inline. Platforms: **YouTube** (iframe, oEmbed, 5s timeout), **Twitter/X** (fxtwitter API, module-level `tweetCache`, shows author/text/photos/stats; image proxy via `pbs.fxtwitter.com`), **Steam** (server-side proxy `/steam/app/:appId`, module-level `steamCache`, shows name/description/price/recommendations in Russian), **Imgur** (direct images + pages + albums), **Coub** (iframe), **Tenor** (iframe), **Giphy** (iframe, multiple URL patterns). Rendered in URL order found in text.
- Popular tab: shouts from last 7 days; dual sort buttons (heart = likes, comment icon = comments) via `popularSort` state in ShoutFeed.
- Content hidden by preferences: placeholder div (crossed-camera icon) rendered instead of removing from DOM — prevents layout jumps.
- **Social links**: 14 platforms (steam, playstation, xbox, battlenet, epicgames, retroachievements, exophase, backloggd, youtube, myshows, telegram, x, discord, boosty), one per platform per user. Plain-text socials (Battle.net, Epic Games, Discord, Telegram) are stored as raw values; any social whose stored value isn't an `http(s)` URL renders as a copy-to-clipboard badge rather than a link.
- Lightbox: drag-to-dismiss (vertical swipe + velocity), Escape, click-outside, scroll lock. Pointer events (unified mouse/touch). Pinch-to-zoom, scroll-to-zoom, pan when zoomed, double-tap/click to toggle zoom.
- **`NotificationDropdown.tsx`**: bell icon + unread badge in Header; notifications as `<a>` elements (right-click open in new tab); actor avatar, text, snippet, relative timestamp; "mark all read" button; infinite scroll via `IntersectionObserver`. Event award notifications (`event_award_*`) get their Russian text from `eventNotificationText()` (names `event.reward_title`; the pending text depends on `event.can_choose`) and link to `event.path` (`/<slug>`); when `path` is null (event hidden) the item renders without a link.
- **Collapsible pinned shout**: eye icon in ShoutCard owner header toggles collapse. State persisted in `localStorage` at `pinnedCollapsed:${shoutId}`; stale keys pruned on feed reset (when current pinned id changes); `unpin_shout` SSE clears the key immediately. `pinCollapsible={false}` (ShoutPage) renders the pin expanded without the collapse control and never writes the key — the stored preference only changes via an explicit click in the feed.
- **Live comments feed (feature 012)**: auth-only header toggle before the gift and the bell opens a right sidebar (desktop 340px, overlays the right edge without shifting `main`; mobile ≤767px full overlay under the header; scrollbar on the left via `direction: rtl` on the scroller). Spec: `specs/012-comments-feed/`.
  - **Data**: buffer of the newest 100 comments, no pagination. Hydrates from `GET /api/v1/comments?limit=100&excludeMine=true&excludeMyShouts=true` (upsert-only merge; throttled to once per 60s, also on tab resume / `online`) and stays live via SSE. The viewer's own comments and comments on the viewer's shouts never enter the buffer (they already arrive as notifications): the server filters the listing, the client filters `new_comment` using the `shout` summary in the event (an event without it is ignored).
  - **SSE**: `new_comment` prepends; `edit_comment` updates the row and the reply line of rows quoting it (`quote` in the event); `delete_comment` removes the row and turns reply lines quoting it into «Комментарий удалён»; `edit_shout` updates the shout quote; `delete_shout` / `remove_shout` drop every row of that shout.
  - **Row** (max 200px tall): one-line shout quote → optional reply line (reply icon, `@author:` profile link, quoted text) → author line (avatar ≈ nick height, nick, time) → body clamped to 4 lines (3 when the reply line is present). Attachments are shown only as a media icon at the end of the quote/body, or alone when there is no text (Constitution III — never a thumbnail). URLs stay plain text. Inline `||spoilers||` behave as in the main feed.
  - **Shout tags**: a row under a `spoiler` shout is always blurred; `nsfw` / `politics` rows are blurred unless `prefs.showNsfw` / `prefs.showPolitics`. Blur covers the shout quote, reply quote, body and media icons — not the avatar, nick or @mentions. First click on a blurred row reveals it (per comment id, in memory), the second navigates.
  - **Clicks**: shout quote → `/shout/:id`; reply line → `/shout/:id?comment=:replyToId`; body / its media icon → `/shout/:id?comment=:id`; avatar, nick, @mention → `/profile/:id`. Navigating closes the panel on mobile only; a revealing click never closes it.
  - **Follow newest**: while at the top the list auto-scrolls to new comments. Scrolling away shows «К новым ↑»; it disappears (and following resumes) on click, at `scrollTop ≤ 48px`, or when scrolling up reaches a row no more than 5s older than the newest comment.
  - **Persistence**: buffer and reveals are in-memory. The desktop open/closed preference lives in `localStorage` (`commentFeedPanelOpen`) and survives refresh and sign-out/sign-in; the panel is only rendered for a signed-in user (never during auth loading). The mobile overlay always starts closed and never reads or writes that key. The event page (`useRoute` page `event`) hides the panel without changing the saved choice; leaving it restores that choice (not on mobile).
- **Inline editing (shout/comment)**: edit button appears for the author within 60s of creation, with a live countdown. Uses `MentionInput` with `populate()` to pre-fill existing content. Saves via `PUT /shouts/:id` or `PUT /comments/:id`; result broadcast via `edit_shout`/`edit_comment` SSE to all clients.

## Mobile & iOS — Known Issues and Rules

These apply to every new UI/UX element. iOS Safari has repeatedly caused regressions.

### Mandatory checks before shipping UI changes
- Test on real iOS Safari (not just Chrome DevTools mobile emulation — they differ significantly)
- Check with virtual keyboard open: `position: fixed` elements shift or get obscured; prefer `position: sticky` or restructure layout
- Check bottom safe area: use `padding-bottom: env(safe-area-inset-bottom)` on any bottom-anchored UI (modals, sticky bars)

### Known iOS Safari gotchas
- **`100vh` is broken** — use `100dvh` (dynamic viewport height) or `window.innerHeight` JS fallback for fullscreen modals/overlays
- **Input zoom** — `font-size < 16px` on `<input>`/`<textarea>` triggers auto-zoom on focus; minimum `16px` on all form inputs
- **`position: fixed` + virtual keyboard** — fixed elements don't stay fixed when keyboard opens; modals and the composer are affected
- **Scroll lock** — `overflow: hidden` on `<body>` doesn't prevent scroll on iOS; use `touch-action: none` or the existing Lightbox scroll-lock pattern
- **`:hover` states** — persist after tap on iOS (no hover-out event); gate hover-only styles with `@media (hover: hover)`
- **Pointer events** — always use pointer events (not separate mouse/touch handlers) for drag/swipe; Lightbox is the reference implementation
- **`-webkit-tap-highlight-color: transparent`** — set on interactive elements to remove the blue flash on tap
- **Backdrop blur** — `-webkit-backdrop-filter` needed alongside `backdrop-filter`
- **Custom pointer-gesture tracking needs `onPointerCancel`, not just `onPointerUp`** — iOS fires `pointercancel` (never `pointerup`) when a touch is interrupted, e.g. backgrounding the tab mid-tap. Any handler that only resets its gesture-start ref on `pointerup` can get stuck reading a stale start point on the next real tap and misclassify it as a drag. `GalleryCarousel.tsx`'s drag handler is the reference implementation (has both `onPointerCancel` and `setPointerCapture`); `PendingMediaStrip.tsx`'s remove control was fixed to match after shipping without it.
- **Tap-vs-swipe velocity math needs a minimum-distance floor** — classifying a gesture as a swipe via `distance > threshold || velocity > threshold` (velocity = dx/elapsed) is unsafe without also requiring `dx` past a small floor (e.g. 10px) first. A few px of natural jitter on a fast real tap, combined with a tiny `elapsed`, can spike the velocity term past threshold from pure arithmetic and get misclassified as a swipe — this is exactly what caused "swipe then immediately tap doesn't open fullscreen" on `GalleryCarousel.tsx` (`SWIPE_MIN_JITTER_DISTANCE`).
- **An async `setState` immediately followed by a synchronous imperative DOM mutation can flash stale content** — if a callback calls e.g. `setCurrentIndex(...)` and then, on the next line, imperatively mutates a ref'd DOM node (`el.style.transform = ...`), the mutation can land before React re-renders with the new state, briefly showing old content at the new position. Fix: move the imperative step into a `useLayoutEffect` keyed on the state that must land first, so it only runs once the DOM already reflects the update (`GalleryCarousel.tsx`'s swipe-settle reset).

### Touch targets
- Minimum 44×44px tap target for all interactive elements (Apple HIG)
- Icon buttons without labels need explicit padding — don't rely on icon size alone
- **Detecting touch vs. mouse/trackpad**: `window.matchMedia('(pointer: coarse)').matches` is the established convention (`EmojiPicker.tsx`, `GifPicker.tsx`, `GalleryCarousel.tsx`) — used both to size tap targets differently per input type and to hide mouse-only fallback controls (e.g. `GalleryCarousel`'s arrow buttons) on touch devices that already have an equivalent gesture (swipe). The inverse, `(hover: hover) and (pointer: fine)`, is used in `SearchDropdown.tsx` where the check needs to be about mouse presence specifically.

### Composer / ShoutInput on mobile
- Emoji picker positioning must account for virtual keyboard height
- Drag-drop for media doesn't exist on iOS; ensure tap-to-upload path is always present and obvious
