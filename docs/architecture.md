# Architecture

## Built so far

```
Browser -> nginx (or Vite in development) -> API -> PostgreSQL
                                                 -> Redis (rate limits, health)
```

- **nginx** serves the web app and proxies `/api` and `/health`, so the browser sees one origin. It is the only container with a public port for the application.
- **The API** validates requests, enforces ownership and stores jobs. It never executes them.
- **PostgreSQL** is the source of truth.

## Planned

```
API -> Redis / BullMQ <-> Workers (1..n) -> PostgreSQL
            ^ pub/sub events from workers to the API, then Socket.IO to browsers
```

- Queue messages will carry only a job ID. Workers will load the payload from PostgreSQL.
- Jobs are committed to PostgreSQL before they are enqueued. A maintenance loop will enqueue any job left in `CREATED`, so a Redis outage delays work instead of losing it.
- Queues: `jobs-priority` (Critical, High), `jobs-standard` (Normal, Low) and `schedule-ticks`. Priority is strict within a queue but not across queues; separate worker slots keep normal work from blocking critical work.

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
- There is no limit on pending jobs per user yet. It arrives with the queue in Phase 4.
