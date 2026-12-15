# API

Interactive documentation is at `/api/docs/`, and the OpenAPI document at `/api/openapi.json`. Request schemas there are generated from the validators the API uses.

## Conventions

- Success: `{ "data": ..., "meta": ... }`. `meta` appears on lists and on job creation.
- Failure: `{ "error": { "code", "message", "details", "requestId" } }`. `details` lists invalid fields. `requestId` matches the `X-Request-Id` header and the server logs.
- Signing in sets a cookie. All `/api` routes need it except register, login, logout and the documentation.
- Another user's data returns 404.

## Endpoints

| Method and path | Purpose |
|---|---|
| `GET /health/live` | Is the process running? |
| `GET /health/ready` | PostgreSQL and Redis status; 503 if either is down |
| `POST /api/auth/register` | Create an account and sign in |
| `POST /api/auth/login`, `POST /api/auth/logout` | Start or end a session |
| `GET /api/auth/me`, `PATCH /api/auth/me` | Profile, timezone and job defaults |
| `POST /api/auth/change-password` | Also ends other sessions |
| `GET /api/job-types` | Job types with payload schemas |
| `POST /api/jobs` | Create and queue a job |
| `GET /api/jobs` | List; filter by `status`, `type`, `priority`, `search`, `createdFrom`, `createdTo`, `archived`; page with `page`, `pageSize` |
| `GET /api/jobs/:id`, `PATCH /api/jobs/:id` | View or edit |
| `POST /api/jobs/:id/cancel` | Cancel |
| `POST /api/jobs/:id/retry` | Run a failed or timed out job again |
| `GET /api/jobs/:id/executions` | Every attempt for a job |
| `GET /api/executions` | Search history by `status`, `type`, `jobId`, `workerId`, `startedFrom`, `startedTo`, `minDurationMs`, `maxDurationMs` |
| `GET /api/executions/:id/logs` | Log lines of one attempt |
| `GET /api/workers`, `GET /api/workers/:id` | Workers and their current state |
| `GET /api/workers/health` | Available workers and total capacity |
| `DELETE /api/jobs/:id` | Archive a finished job |
| `GET /api/queues`, `GET /api/queues/:name/stats` | Live queue counts |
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

## Repeating a request safely

Send an `idempotencyKey` when creating a job. Repeating the same request returns the original job with status 200 and `meta.replayed: true`. Using the key for a different job returns 409.

## When limits or outages apply

| Status and code | Meaning |
|---|---|
| 429 `RATE_LIMITED` | Too many requests; see `Retry-After` |
| 429 `PENDING_JOB_LIMIT` | You have too many unfinished jobs |
| 503 `SYSTEM_BUSY` | Too many unfinished jobs across all users |
| 503 `QUEUE_UNAVAILABLE` | Queue statistics need Redis, which is down |

Creating a job still works while Redis is down. It returns 201 with status `CREATED`, and the job is queued automatically once Redis is back.
