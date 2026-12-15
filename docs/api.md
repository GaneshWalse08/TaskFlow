# API

Interactive documentation is at `/api/docs/`, and the OpenAPI document at `/api/openapi.json`. Request schemas there are generated from the validators the API uses.

## Conventions

- Success: `{ "data": ..., "meta": ... }`. `meta` appears on lists and on job creation.
- Failure: `{ "error": { "code", "message", "details", "requestId" } }`. `details` lists invalid fields. `requestId` matches the `X-Request-Id` header and `traceId` in the server logs. A job also returns the `traceId` of the request that last queued it.
- Signing in sets a cookie. All `/api` routes need it except register, login, logout and the documentation.
- Another user's data returns 404.

## Endpoints

| Method and path | Purpose |
|---|---|
| `GET /health/live` | Is the process running? |
| `GET /health/ready` | PostgreSQL and Redis status; 503 if either is down |
| `POST /api/auth/register` | Create an account and sign in |
| `POST /api/auth/login`, `POST /api/auth/logout` | Start or end a session |
| `GET /api/auth/me`, `PATCH /api/auth/me` | Profile, timezone, job defaults and notification preferences |
| `POST /api/auth/change-password` | Also ends other sessions |
| `GET /api/job-types` | Job types with payload schemas |
| `POST /api/jobs` | Create and queue a job |
| `GET /api/jobs` | List; filter by `status` (one, or several separated by commas), `type`, `priority`, `scheduleId`, `search`, `createdFrom`, `createdTo`, `archived`; page with `page`, `pageSize` |
| `GET /api/jobs/:id`, `PATCH /api/jobs/:id` | View or edit |
| `POST /api/jobs/:id/cancel` | Cancel |
| `POST /api/jobs/:id/retry` | Run a failed or timed out job again |
| `GET /api/jobs/:id/executions` | Every attempt for a job |
| `GET /api/executions` | Search history by `search` (job name), `status`, `type`, `jobId`, `workerId`, `startedFrom`, `startedTo`, `minDurationMs`, `maxDurationMs` |
| `GET /api/executions/:id/logs` | Log lines of one attempt |
| `POST /api/schedules`, `GET /api/schedules` | Create or list recurring schedules |
| `GET /api/schedules/preview` | Next run times for a `cronExpression` and `timezone` |
| `GET /api/schedules/:id`, `PATCH /api/schedules/:id`, `DELETE /api/schedules/:id` | View, edit or delete |
| `POST /api/schedules/:id/pause`, `POST /api/schedules/:id/resume` | Stop or restart future runs |
| `GET /api/analytics/overview` | Your job counts and last 24 hours |
| `GET /api/analytics/jobs` | Your results over time; `range` is `1h`, `24h`, `7d` or `30d`; filter by `type` and `priority` |
| `GET /api/analytics/performance` | Throughput, waiting time and queue backlog of the whole platform, by `range` |
| `GET /api/analytics/workers` | Worker utilization by `range` |
| `GET /api/errors` | Unexpected errors by `state` (`open` or `resolved`); administrators only |
| `POST /api/errors/:fingerprint/resolve` | Mark an error as resolved; administrators only |
| `GET /api/system` | Environment name |
| `GET /api/workers`, `GET /api/workers/:id` | Workers and their current state |
| `GET /api/workers/health` | Available workers and total capacity |
| `DELETE /api/jobs/:id` | Archive a finished job |
| `GET /api/queues`, `GET /api/queues/:name/stats` | Live queue counts and recent throughput |
| `GET /api/queues/:name/jobs` | Queue entries by `state`; administrators only |
| `POST /api/files?name=<file name>` | Upload PNG, JPEG, WebP or CSV as the raw body |
| `GET /api/artifacts/:id`, `DELETE /api/artifacts/:id` | Download or delete a file |

## Example

```sh
curl -c cookies.txt -H 'Content-Type: application/json' \
  -d '{"name":"Ada","email":"ada@example.com","password":"a-long-password"}' \
  http://localhost:8080/api/auth/register

curl -b cookies.txt -H 'Content-Type: application/json' \
  -d '{"name":"Sales","type":"CSV_PROCESSING","payload":{"csv":"region,total\nnorth,10","summarize":["total"]}}' \
  http://localhost:8080/api/jobs
```

## Schedules

```json
{
  "name": "Morning report",
  "type": "DEMO_TASK",
  "payload": { "durationMs": 1000 },
  "cronExpression": "0 9 * * 1-5",
  "timezone": "Asia/Kolkata"
}
```

Cron expressions have five fields: minute, hour, day of month, month, day of week. `timezone` is an IANA name and defaults to the one in your profile; offsets such as `+05:30` are refused. [Architecture](architecture.md#scheduling) describes what happens to missed and overlapping runs.

## Live events

Connect with a Socket.IO client at `/socket.io`, using the WebSocket transport and the session cookie. The server sends `job`, `schedule`, `worker` and `queues`, and ignores anything sent to it. Read the new state through the REST API after an event; see [Architecture](architecture.md#live-updates).

A refused connection reports `UNAUTHORIZED`, `TOO_MANY_CONNECTIONS` or `UNAVAILABLE`. The last means live events are down: poll and try again later.

## Repeating a request safely

Send an `idempotencyKey` when creating a job. Repeating the same request returns the original job with status 200 and `meta.replayed: true`. Using the key for a different job returns 409.

## When limits or outages apply

| Status and code | Meaning |
|---|---|
| 429 `RATE_LIMITED` | Too many requests; see `Retry-After` |
| 429 `PENDING_JOB_LIMIT` | You have too many unfinished jobs |
| 429 `SCHEDULE_LIMIT` | You have the most schedules allowed, 100 by default |
| 503 `SYSTEM_BUSY` | Too many unfinished jobs across all users |
| 503 `QUEUE_UNAVAILABLE` | Queue statistics need Redis, which is down |

Creating a job still works while Redis is down. It returns 201 with status `CREATED`, and the job is queued automatically once Redis is back.
