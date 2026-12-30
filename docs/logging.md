# Logging Reference

Containers write to stdout; Grafana Alloy ships that to Grafana Cloud (Loki). There are no log files.

## Rules

**Two levels.**
- `info` — something happened. Includes refused requests (4xx) and handled fallbacks, such as a Steam lookup falling back to the public profile.
- `error` — something is broken and someone should look: 5xx, failed jobs, files that could not be removed, emails that were not sent.

**A line must answer one of these:** who did what to which object; why it was refused; how far a process got; what changed irreversibly; how long it took. No "Fetching…" / "Returning…" lines.

**Never log** emails, codes, passwords, cookies, a typed login, post or comment text, search text. `logger.js` redacts such top-level fields and scrubs emails and Prisma query arguments out of errors, but that is a safety net.

**Log an error once**, where it is handled, as `{ err }`. Code that rethrows does not log.

**Messages are short, fixed English text**; anything variable goes in fields. No `console.*` in `api/src` or `workers/src`, except the browser-side `admin-dashboard.jsx` and the `preview-expiry.ts` CLI.

## Using it

```js
import { createLogger, startFlow } from "../logger.js";
const log = createLogger("media");          // sets `module`
log.info({ giphyId }, "gif favorite added");
log.error({ err }, "giphy search failed");
```

`reqId` and `userId` (API) or `job` and `jobId` (worker) are added by themselves to anything logged while handling a request or job, through `AsyncLocalStorage`.

- **A callback that a library calls outside that context loses them.** multer does this: wrap its callback in `keepRequest(…)`.
- `api/src/logger.js` and `workers/src/logger.ts` are copies; change both.
- New worker jobs are created with `createJobWorker()` (`workers/src/helpers/job-worker.ts`), never `new Worker()`: it sets the job context and logs failures.

### Request line

`api/src/request-log.js` writes one line (`msg: "request"`) per finished request that is a write, a 4xx/5xx, or slower than 1 s. Fast successful reads are only in the nginx log. `reason` is the `error` message sent to the client, so routes do not log their own refusals. `/api/v1/health` and the SSE stream are skipped. The query string is never logged.

`errorHandler`, the last middleware, logs what no route handled and answers `{ error: "Что-то пошло не так" }`.

### Breadcrumbs: `startFlow`

For a process with several steps that are slow, external or irreversible:

```js
const flow = startFlow(log, "media_upload", { bytes });  // media_upload started
flow.step("files_moved", { mediaId });                   // fields stay on all later lines
flow.done();                                             // or flow.fail(err): adds `after`, the last step
```

- Log a step written in a DB transaction only **after the commit**.
- A handler or job that throws fails its open flow by itself. Call `flow.fail` only where the error is swallowed or answered locally.
- A flow with no `done` or `failed` was refused: the request line with the same `reqId` has the reason.
- A process continued in a later request passes `{ resumed: true }`. Sign-up, password reset and email change are joined by `codeId`, the `verification_codes` row id.

| Flow | Steps between `started` and `done` |
|---|---|
| `media_upload`, `gif_upload` | `validated`, `variants_written`, `files_moved` (video: `files_moved` only) |
| `avatar_upload` | `validated`, `variants_written` |
| `create_shout`, `create_comment` | `youtube_fetched`, `saved`, `poll_saved`, `broadcast` |
| `register`, `password_reset`, `email_change` | `code_created`, `code_sent`; second request: `resumed`, `code_checked` |
| `event_join` | `steam_resolved` |
| `event_play`, `award_change` | a single line each |
| `event_phase` | `awards_computed` |
| `db_backup` | `dump_written` |
| `media_reclaim`, `image_expiry`, `video_expiry` | `batch`, per full page |
| `notification_cleanup`, `original_downgrade` | none |

`event_phase` and `original_downgrade` log only when there is work. Daily jobs always log `started` and `done`.

## nginx

`nginx.conf` / `nginx-dev.conf` write a JSON access log. nginx generates the request id and passes it to the API as `X-Request-Id`, so one `reqId` finds both lines. Query strings are stripped. The `media` container logs no access: the outer nginx already does.

**Real client IP.** Traffic comes through Cloudflare. `real_ip_header CF-Connecting-IP`, trusted only from Cloudflare's ranges, sets the visitor's address for the log, for `X-Forwarded-For` and so for `req.ip` and the IP-based rate limits. If https://www.cloudflare.com/ips/ changes, update both files.

## Shipping: Grafana Alloy

`alloy/config.alloy`, run by the `alloy` (`alloy-dev`) service in the prod and dev droplet stacks, not locally. It reads all compose containers through the Docker socket.

- **Labels are only `service`, `env`, `level`.** Do not add ids, IPs or paths as labels: every value starts a new stream. Search them in the line.
- Emails are scrubbed from every line, because Postgres prints the duplicate one on a unique violation, and query strings from nginx's plain-text error log.
- The Docker socket is root access to the host: keep the image version pinned and publish no port.
- Containers keep at most 3 × 10 MB of local logs (`x-logging` in the compose files).
- The deploy copies `alloy/config.alloy` to `/opt/vopli/alloy/` and restarts the service.

**First-time setup**, once per droplet: create a Grafana Cloud access policy token with only `logs:write`, then set `GRAFANA_LOKI_URL` (ends in `/loki/api/v1/push`), `GRAFANA_LOKI_USER` and `GRAFANA_LOKI_TOKEN` in `/opt/vopli/.env`. Without them Alloy delivers nothing; the site is unaffected.

### Useful queries

```logql
{env="prod"} |= "<reqId, userId, mediaId or codeId>"
{env="prod", level="error"}
{service="api"} | json | msg="request" | status >= 400 | line_format "{{.status}} {{.path}} {{.reason}}"
{service="nginx"} | json | seconds > 2
```

Alerts to create in Grafana:
- 5xx: `sum(count_over_time({env="prod", service="nginx", level="error"}[5m]))` above a few
- worker errors: `sum(count_over_time({env="prod", service="worker", level="error"}[10m])) > 0`
- backup missing: `absent_over_time({env="prod", service="worker"} |= "db_backup done" [26h])`
