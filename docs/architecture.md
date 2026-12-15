# Architecture

## Built so far

```
Browser -> nginx (or Vite in development) -> API -> PostgreSQL
                                                 -> Redis (BullMQ queues, rate limits)
```

- **nginx** serves the web app and proxies `/api` and `/health`, so the browser sees one origin. It is the only container with a public port for the application.
- **The API** validates requests, enforces ownership and stores jobs. It never executes them.
- **PostgreSQL** is the source of truth. Redis delivers work and can be rebuilt from it.

## Queues

| Queue | Priorities, in order |
|---|---|
| `jobs-priority` | Critical, then High |
| `jobs-standard` | Normal, then Low |

- **Order is strict within a queue and undefined between them.** Workers will reserve separate slots for each queue, so a flood of normal jobs cannot block critical ones. The cost is that Low jobs can wait indefinitely behind a constant stream of Normal ones.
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

## Planned

```
Redis / BullMQ <-> Workers (1..n) -> PostgreSQL
      ^ pub/sub events from workers to the API, then Socket.IO to browsers
```

- Recurring schedules will add a `schedule-ticks` queue.

## Decisions

| Decision | Reason | Trade-off |
|---|---|---|
| Session token in an httpOnly, SameSite=Strict cookie | Page scripts cannot read it | Needs cross-site request checks, done with the `Origin` header |
| User loaded from the database on every request | Password and role changes apply immediately | One indexed query per request |
| Files stored in PostgreSQL | Workers on any host can read them without another service | Larger database, so size is capped per file and per user |
| Another user's job returns 404, not 403 | Does not reveal that it exists | None significant |
| Rate limits in Redis, with an in-memory fallback | Shared by all API instances, and still active if Redis fails | During an outage each instance counts separately |
| Prisma 7.10 and TypeScript 6.0 | Prisma 8 is a release candidate; typescript-eslint does not support TypeScript 7 | Upgrades needed later |

## Security

- Passwords are hashed with bcrypt. Input over bcrypt's 72-byte limit is refused, not truncated.
- Login does the same hashing work for unknown emails, so timing does not reveal accounts.
- Request schemas reject unknown fields, so a client cannot set `userId`, `status` or `role`.
- HTTP job URLs that name IP addresses or internal hosts are refused. A public hostname can still resolve to a private address, so **the Phase 5 HTTP handler must also check the resolved IP**.
- HTTP jobs cannot include credential headers, because payloads are stored unencrypted.
- Uploads are checked by content and always served as downloads.
- Logs exclude credentials, payloads, headers and query strings.

## Known limitations

- Logout clears the browser's cookie but does not revoke the token. A copied token works until it expires (8 hours by default) or the password changes.
- The login limit is per IP address only, so it does not stop guessing spread across many addresses.
- There is no password reset or email verification.
- A job that Redis loses without disconnecting can wait up to 5 minutes to be restored.
