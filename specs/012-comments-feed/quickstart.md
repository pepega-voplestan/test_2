# Quickstart: Live Comments Feed Sidebar

**Feature**: `012-comments-feed`

## Local run

```sh
make install
cd web && npm run dev
# or: make local → http://localhost:3006
```

Sign in with a real session (SSE and hydrate require auth cookies).

## Smoke checklist

1. **Toggle** — Header shows comments icon before the bell; click opens sidebar; click again closes.
2. **Hydrate** — Opening the panel shows the newest comments by other users on other users' shouts (or empty copy if none); the scrollbar is on the left; no row is taller than 200px.
3. **Own content** — Your own comment, and someone's comment on your shout, never appear — neither after a reload nor live.
4. **Live** — Post a comment from another browser/session; row appears at top without reload.
5. **Edits/deletes** — From the other session: edit and delete a comment, edit and delete a shout, edit and delete a comment that another row replies to; the sidebar follows each change.
6. **Highlight** — Close panel, wait for a new comment, see the toggle icon turn white; open panel → highlight clears.
7. **Media** — A comment/shout with image/GIF/video/YouTube shows a media icon after its text, or only the icon when it has no text (no thumbnail).
8. **Tags** — A comment on a Спойлер / Политика / NSFW shout is blurred except avatar, nick and mentions; first click reveals, second navigates. Enable «Показывать NSFW контент» / «Показывать политический контент» in the profile → matching rows are no longer blurred.
9. **Ignore** — Ignore an author; their sidebar rows show soft-hide overlay; click to reveal.
10. **Jump** — Comment text → `/shout/…?comment=…`; shout quote → the shout; reply line → the parent comment; avatar / nick / mention → profile.
11. **Pinned** — Collapse the pinned shout, jump to a comment on it → pin expands and comment is visible.
12. **Follow newest** — Scroll down: «К новым ↑» appears and new comments no longer move the list. Click it, or scroll back to the top: it disappears and the list follows new comments again.
13. **Persistence** — Open the sidebar on desktop, reload → still open. Log out → sidebar and icon are gone. Log in → sidebar is open again.
14. **Mobile** — DevTools ≤767px width: panel is a full-bleed overlay under the header; navigating from a row closes it; reload → it starts closed.

## Automated

```sh
cd web && npm run test -- CommentFeed
cd api && npm test -- comments   # needs TEST_DATABASE_URL (PostgreSQL)
```
