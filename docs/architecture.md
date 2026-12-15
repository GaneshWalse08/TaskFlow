# Architecture

## Overview

```mermaid
flowchart LR
  B([Browser]) --> C["Caddy<br/>HTTPS, production only"] --> N[nginx]
  N -- static files --> B
  N -- "/api, /socket.io" --> A1[API 1]
  N --> A2[API n]
  A1 & A2 --> P[(PostgreSQL)]
  A1 & A2 <--> R[(Redis)]
  R --> W1[Worker 1]
  R --> W2[Worker n]
  W1 & W2 --> P
  W1 & W2 -. events .-> R
```

- **nginx** serves the web app and proxies `/api` and `/health`, so the browser sees one origin. In production, Caddy sits in front of it and handles HTTPS.
- **The API** validates requests, enforces ownership and stores jobs. It also turns due schedules into jobs and sends live updates to browsers. It never executes jobs.
- **PostgreSQL** is the source of truth. Redis delivers work and can be rebuilt from it.

## Queues

| Queue | Priorities, in order |
|---|---|
| `jobs-priority` | Critical, then High |
| `jobs-standard` | Normal, then Low |

- **Order is strict within a queue and undefined between them.** Workers reserve separate slots for each queue, so a flood of normal jobs cannot block critical ones. The cost is that Low jobs can wait indefinitely behind a constant stream of Normal ones.
- **Delayed and failed jobs are BullMQ states, not separate queues.** Moving jobs between queues would add ways to lose them.
- **Messages carry only the job ID and its `dispatchVersion`.** Workers load the rest from PostgreSQL.

### Getting a job into the queue

PostgreSQL and Redis cannot share a transaction, so the API commits the job first and enqueues it second. The dispatcher, which runs in every API process, repairs anything interrupted in between:

| Task | When | What it fixes |
|---|---|---|
| Relay | Every 5 seconds and when Redis reconnects | Jobs still `CREATED` because Redis was down or the API stopped |
| Reconcile | Every 5 minutes and when Redis reconnects | Jobs recorded as queued that Redis no longer has |

Both are safe to run at the same time in several processes. A job's message ID is fixed, so adding it twice has no effect, and status changes are conditional.

### Edits and cancellation

Editing a scheduled job raises `dispatchVersion` and queues a new message. Cancelling changes the database first and then removes the message. In both cases a leftover message is harmless: a worker must match the current version and a claimable status, so it ignores the old one.

### Limits

Each user can have 1,000 unfinished jobs (429 beyond that) and the whole system 50,000 (503). Both are configurable. The system-wide count is cached for 2 seconds, so it can be overshot slightly.

## Workers

A worker is a separate process that shares only PostgreSQL and Redis with the API. Any number can run, on any host.

| Part | Job |
|---|---|
| `runtime.js` | Starts one BullMQ consumer per queue, and handles shutdown |
| `engine/processor.js` | Takes one message from claim to recorded result |
| `engine/execution-store.js` | All database writes about attempts; decides who owns a job |
| `engine/thread-runner.js` | Runs CPU-heavy work off the main thread |
| `engine/side-effects.js` | Remembers actions on other systems, for idempotency |
| `handlers/` | One handler per job type |
| `monitoring/heartbeat.js` | Registers the worker and reports that it is alive |

To add a job type, add its name and payload schema to the registry in `packages/validation` and a handler in `apps/worker/src/handlers`. A unit test fails until both exist.

[Failure recovery](failure-recovery.md) covers crashes, retries, locks and idempotency.

## Scheduling

A job that runs once later is an ordinary job with a delay in BullMQ. A recurring schedule is a `JobSchedule` row that creates a new, separate job each time it is due.

The scheduler runs in every API process and looks for due schedules once a second. For each one, a single PostgreSQL transaction:

1. locks the schedule row, skipping it if another process has it
2. creates the job
3. moves `nextRunAt` forward

A crash therefore leaves either both changes or neither, and a restart cannot lose or repeat a run. A unique constraint on `(scheduleId, scheduledFor)` is the second defence. The new job then goes to the queue like any other.

| Situation | What happens |
|---|---|
| The API was down for several runs | One catch-up job, not one per missed run |
| The previous run has not finished | This run is skipped, and the schedule shows why |
| The user or system has too many unfinished jobs | Skipped, with the reason |
| The schedule is resumed after a pause | Continues from the next run; runs missed while paused are not made up |
| The schedule is edited | Future runs change; jobs already created do not |
| The schedule is deleted | Its jobs and their history stay |

Cron expressions have five fields and are evaluated in the schedule's timezone, including daylight saving changes.

## Live updates

```mermaid
flowchart LR
  S[Worker or API] --> R[Redis pub/sub] --> A[Every API process] -- Socket.IO --> B[Browser] -- "reads new state" --> API[REST API]
```

**Events are hints, not data.** An event says that a job, schedule, worker or queue changed, and the page reads the current state again through the REST API. A lost, repeated or late event cannot leave wrong data on the page, and the REST API's ownership checks always apply.

| Event | Sent to | Contains |
|---|---|---|
| `job`, `schedule` | The owner only | ID; for jobs also name, type and status |
| `worker` | Every signed-in user | Worker ID and status |
| `queues` | Every signed-in user | Nothing; at most once a second |

- **Access:** a connection needs the session cookie and an allowed `Origin`. It is closed when the session expires or the password changes. Each user can have 20.
- **Redis down:** the API closes live connections instead of leaving them silent. Pages show "Polling" and ask for updates every 5 seconds until they can reconnect, then reload their data. While live they still poll every 30 seconds as a safety net.
- **Many changes at once:** pages refresh at most every 2.5 seconds, and not at all while hidden.
- **WebSocket only:** a browser stays on one API process, so a load balancer needs no sticky sessions.

## Monitoring

Metrics, logs, traces and error reports are described in [Observability](observability.md). Three design choices:

- **Metrics are SQL over execution records**, so they cannot disagree with the history a user sees. Very large tables would need summary tables instead.
- **Only the queue length is sampled**, because Redis does not keep its past.
- **Error reports go to PostgreSQL** rather than to an outside service, so a new installation has them without an account. They use their own code path, and a failure to store one never affects a job.

## Web app

React with TanStack Query for server data, React Router, Tailwind and shadcn/ui components. Forms use the same Zod schemas as the API. Filters are kept in the URL, so a filtered page can be reloaded or shared.

## Decisions

| Decision | Reason | Trade-off |
|---|---|---|
| Session token in an httpOnly, SameSite=Strict cookie | Page scripts cannot read it | Needs cross-site request checks, done with the `Origin` header |
| User loaded from the database on every request | Password and role changes apply immediately | One indexed query per request |
| Files stored in PostgreSQL | Workers on any host can read them without another service | Larger database, so size is capped per file and per user |
| Another user's job returns 404, not 403 | Does not reveal that it exists | None significant |
| Recurring schedules driven by PostgreSQL, not BullMQ's job schedulers | The job and the next run time change in one transaction, so there is no second copy in Redis to keep in step | One small indexed query per second in each API process, and runs can start up to a second late |
| Live events trigger a new read instead of carrying data | Pages cannot drift from the database, and access rules exist in one place | More REST requests, limited by refresh intervals |
| Rate limits in Redis, with an in-memory fallback | Shared by all API instances, and still active if Redis fails | During an outage each instance counts separately |
| One trace ID instead of OpenTelemetry | Answers "what happened to this job" without a collector and a trace store | No timing spans inside an attempt |
| Docker Compose on one server, not Kubernetes | The load measured in the [benchmarks](benchmark-report.md) fits one server, and the setup stays understandable | No automatic failover or scaling |
| Caddy for HTTPS in production | Obtains and renews certificates without extra tools | One more proxy in the path |
| Plain JavaScript (ES modules), without TypeScript | No compile step: the source runs directly in Node.js | Wrong types show up in tests or at run time, so Zod checks all input and the tests cover every service |
| Prisma 7.10 | Prisma 8 is a release candidate | Upgrade needed later. Prisma generates TypeScript, so `generate.js` converts it. |

## Security

- Passwords are hashed with bcrypt. Input over bcrypt's 72-byte limit is refused, not truncated.
- Login does the same hashing work for unknown emails, so timing does not reveal accounts.
- Request schemas reject unknown fields, so a client cannot set `userId`, `status` or `role`.
- HTTP job URLs that name IP addresses or internal hosts are refused. The HTTP handler then checks the resolved IP address as it connects, because a public hostname can point to a private address. Redirects are not followed.
- HTTP jobs cannot include credential headers, because payloads are stored unencrypted.
- Uploads are checked by content and always served as downloads.
- Users see the message of expected job errors only. Unexpected errors show a generic message, and the details go to the log.
- Any signed-in user can see workers, but not other users' jobs on them. Only administrators see hostnames and process IDs.
- Logs exclude credentials, payloads, headers and query strings.

## Known limitations

- Logout clears the browser's cookie but does not revoke the token. A copied token works until it expires (8 hours by default) or the password changes.
- Notifications are kept in the browser, and only for events that arrive while the app is open.
- Jobs waiting to run can be edited through the API but not in the dashboard.
- The login limit is per IP address only, so it does not stop guessing spread across many addresses.
- There is no password reset or email verification.
- A running job cannot be cancelled. It ends by finishing or timing out.
- PDF reports support Latin text only, because they use the standard PDF fonts.
- Records of simulated emails and side effects are kept when a user is deleted.
- PostgreSQL and Redis are single instances. If their server fails, TaskFlow stops until it returns.
- One worker process levels off at about 110 to 120 jobs per second, so higher rates need more processes.
- Nothing sends alerts. An uptime monitor can watch `/health/ready`.
- Execution history is kept forever. A busy installation would need to delete or archive old attempts.
- A job that Redis loses without disconnecting can wait up to 5 minutes to be restored.
