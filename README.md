# TaskFlow

A distributed job scheduling and processing platform. Users submit background work to run now, later or on a schedule. Independent worker processes do the work, survive crashes, and report back to a live dashboard.

![Overview page with job counts, a chart of attempts, recent activity and busy workers](docs/images/overview.png)

**Contents:** [Problem](#the-problem) · [Features](#features) · [Quick start](#quick-start) · [Architecture](#architecture) · [Reliability](#reliability) · [Benchmarks](#benchmarks) · [Testing](#testing) · [Screenshots](#screenshots) · [Limitations](#limitations-and-future-work) · [Documentation](#documentation)

## The problem

A web request should answer in milliseconds, but real work often takes longer: producing a report, processing a file, calling a slow service. Moving that work to the background raises harder questions:

- What happens to a job when the machine running it dies?
- How do you avoid sending the same email twice when a job is repeated?
- What if the queue and the database disagree?
- How do several machines share the work without doing it twice?
- How does the user find out what happened?

TaskFlow is a working answer to these questions, with tests that kill real processes to check it.

## Features

- **Jobs:** CSV processing, PDF reports, image resizing, JSON transformation, HTTP requests, simulated email, and a demonstration task that fails on request. Four priorities, timeouts, and automatic or manual retries.
- **Scheduling:** run once at a chosen time, or repeatedly on a cron schedule in any timezone. No run is lost or created twice when a server restarts.
- **Distributed workers:** any number of processes on any number of hosts, with separate slots for urgent work.
- **Failure recovery:** crashed workers, Redis and API restarts, lost queue data, and results that arrive too late.
- **Live dashboard:** changes appear without reloading, and only for the owner of a job.
- **Observability:** throughput, waiting time, worker utilization and queue backlog from real records; one trace ID through API, queue and worker logs; grouped error reports for administrators.
- **Security:** httpOnly session cookies, ownership checks on every query, rate limits, protection against requests to internal addresses, and logs without credentials or job data.

## Technology

| Part | Choice |
|---|---|
| Frontend | React 19, JavaScript, Vite, TanStack Query, Tailwind CSS, shadcn/ui, Recharts |
| API | Node.js 24, Express 5, Zod, Socket.IO, OpenAPI |
| Queue | Redis 7 with BullMQ |
| Workers | Separate Node.js processes, with threads for CPU-heavy jobs |
| Database | PostgreSQL 17 with Prisma |
| Infrastructure | Docker Compose, nginx, Caddy for HTTPS, GitHub Actions |
| Tests | Vitest, Supertest, Playwright |

## Quick start

You need Docker and Node.js 24.11 or later.

```sh
npm install
npm run setup                        # creates .env with random secrets
docker compose up -d --build --wait web worker
npm run demo:data                    # optional: an account with real example jobs
```

Open <http://localhost:8080>. The API documentation is at <http://localhost:8080/api/docs/>. The [demo guide](docs/demo.md) is a ten-minute walk through the system.

### Developing on the host

```sh
npm run infra        # PostgreSQL and Redis only
npm run db:migrate
npm run dev          # API on :4000, one worker, and web on :5173, with live reload
```

If the full Docker stack is also running, its workers share the same queues and will take some of the jobs. Stop them with `docker compose stop api worker web`.

### Settings

`npm run setup` creates `.env` from [`.env.example`](.env.example), which explains every setting. Redis uses host port 6380 so that it can run next to another Redis.

### Commands

| Command | Purpose |
|---|---|
| `npm run check` | Lint, unit and integration tests |
| `npm run test:e2e` | Browser and recovery tests on a disposable Docker stack |
| `npm run benchmark` | Load tests on a disposable Docker stack |
| `npm run demo:data` | Create an account with example jobs |
| `npm run demo:crash` | Kill a worker mid-job and watch another recover it |
| `npm run trace -- <job ID>` | All log lines about one job, from every service |
| `npm run make-admin -- <email>` | Give a user the admin role |
| `npm run db:migrate:dev -- --name <name>` | Create a migration after changing the schema |
| `docker compose up -d --scale worker=4` | Run more workers |

## Architecture

```mermaid
flowchart LR
  B([Browser]) -- "REST and WebSocket" --> N[nginx]
  N --> A["API<br/>(1 or more)"]
  A -- "save jobs first" --> P[(PostgreSQL<br/>source of truth)]
  A -- "then queue them" --> R[(Redis<br/>BullMQ)]
  R -- deliver --> W["Workers<br/>(1 or more)"]
  W -- "claim, record results" --> P
  W -. events .-> R
  R -. events .-> A
```

- **PostgreSQL decides, Redis delivers.** Job status, attempts and ownership live in PostgreSQL. Redis can lose everything, and the queues are rebuilt.
- **The API never runs jobs.** It validates, stores and queues them.
- **Workers share nothing with the API** except the two databases, so either side can be restarted or scaled alone.

### A job from start to finish

```mermaid
sequenceDiagram
  actor U as User
  participant A as API
  participant P as PostgreSQL
  participant R as Redis
  participant W as Worker
  U->>A: Create job
  A->>P: Save job (CREATED)
  A->>R: Add message: job ID and version only
  A->>P: QUEUED
  A-->>U: 201
  R->>W: Deliver message, locked
  W->>P: Claim: new attempt, RUNNING
  W->>W: Run handler
  W->>P: Save result and COMPLETED in one transaction
  W->>R: Remove message
  W-->>A: Event through Redis
  A-->>U: "Job changed", page reads the new state
```

### Queues and workers

There are two queues: one for Critical and High priority, one for Normal and Low. Each worker keeps separate slots for both, so a flood of ordinary jobs cannot block urgent ones. CPU-heavy jobs run in threads, which keeps the main thread free to renew locks.

### API

REST with one response format, cookie sessions and an OpenAPI document generated from the same schemas that validate requests. The running app serves interactive documentation at `/api/docs/`, and [API](docs/api.md) lists the endpoints.

### Data

| Table | Holds |
|---|---|
| `Job`, `JobSchedule` | What to run, and when |
| `JobExecution`, `ExecutionLog` | One row per attempt, never reused, with its log lines |
| `Worker` | Worker processes and their heartbeats |
| `SideEffect` | Actions on other systems, so that a repeat can recognise them |
| `JobArtifact` | Uploaded and generated files |
| `QueueSnapshot`, `ErrorReport` | Queue length over time, and unexpected errors |
| `User`, `AuditLog` | Accounts, and who did what |

## Reliability

Jobs run **at least once**. Exactly once is not possible when a machine can die between doing something and recording it, so TaskFlow makes repeats harmless instead.

| If this fails | This happens |
|---|---|
| A worker crashes | Its lock expires, and another worker takes over within 30 to 60 seconds. It does not use up a retry. |
| A worker freezes and returns late | Its result is refused, because its attempt was already closed |
| The API stops between saving and queueing a job | The dispatcher finds the job and queues it |
| Redis loses its data | Unfinished jobs are restored from PostgreSQL |
| The API is down when schedules are due | One catch-up run per schedule when it returns |
| A crash after an email was sent | The stored idempotency key prevents a second one |
| A crash during a POST to another system | The job stops and reports that the outcome is unknown, rather than risk a duplicate |

### Idempotency

- **Creating a job:** a request can carry an idempotency key, so sending it twice creates one job.
- **Running a job:** each message has a version, and a worker must claim the job in PostgreSQL first. Old or duplicate messages are ignored.
- **Acting on other systems:** the worker stores a key before it acts. A repeated attempt sees the key and knows whether the action finished.

Job statuses are changed only by conditional updates, so two processes can never both claim, cancel or retry a job. See [Failure recovery](docs/failure-recovery.md) and [Job lifecycle](docs/job-lifecycle.md).

## Benchmarks

Measured on one laptop (Ryzen 7 5800H, 16 threads) that ran the workers, the databases and the load generator together. Each value is the median of three runs.

| Workload | 1 worker | 2 workers | 4 workers | 8 workers |
|---|---|---|---|---|
| Jobs that wait 100 ms, 5 slots per worker | 40 jobs/s | 79 | 152 | 263 |
| Empty jobs, 10 slots per worker | 119 jobs/s | 201 | 300 | 387 |
| 1 MB CSV files, 4 slots per worker | 8 jobs/s | 11 | 13 | 13 |

- Scaling is **not linear**. All processes share one computer, and CSV jobs stop gaining once its processor is full.
- One worker process levels off at about 110 to 120 jobs per second.
- At a steady 100 jobs per second, the average wait was 30 ms.

The [benchmark report](docs/benchmark-report.md) explains the method, the limits and how to repeat the tests.

## Testing

| Suite | Tests | Command |
|---|---|---|
| Unit | 121 | `npm run test:unit` |
| Integration and distributed system | 135 | `npm run test:integration` |
| Browser and recovery | 15 | `npm run test:e2e` |

All passed on the last run. Integration tests need `npm run infra`; they use real PostgreSQL and Redis, and their own database. The browser tests kill a worker, restart Redis and restart every API in the middle of a job.

The [test report](docs/test-report.md) lists what is covered, what is not, and the defects found.

## Screenshots

| | |
|---|---|
| ![Job page with three attempts, the first two failed](docs/images/job-retries.png) A job that failed twice and then succeeded | ![Platform analytics with throughput, backlog, waiting time and worker activity](docs/images/analytics-platform.png) Platform analytics |
| ![Workers with their current jobs and slots](docs/images/workers.png) Workers at work | ![Form for a recurring job with a preview of its next runs](docs/images/create-schedule.png) Creating a schedule, with a preview of its next runs |
| ![Queues with waiting and active jobs](docs/images/queues.png) Queues | ![Job page with the result of a CSV job](docs/images/job-result.png) The result of a job |

More are in [`docs/images`](docs/images). `npm run screenshots` takes them again from a real, disposable stack.

## Deployment

`docker-compose.prod.yml` adds HTTPS with automatic certificates, closes all other ports, and restricts the containers. See [Deployment](docs/deployment.md) for the steps, updates, scaling and backups.

For a demo without a server of your own, [Free deployment](docs/deploy-free.md) runs everything on free hosting plans, with lower limits.

## Limitations and future work

Known limitations:

- PostgreSQL and Redis run as single instances, so the server they run on is a single point of failure.
- A running job cannot be cancelled. It ends by finishing or timing out.
- Low priority jobs can wait indefinitely behind a constant stream of Normal ones.
- Logging out clears the browser's cookie but does not revoke a copied token before it expires.
- There is no password reset, email verification or real email sending.
- Waiting jobs can be edited through the API, but not in the dashboard.

[Architecture](docs/architecture.md#known-limitations) has the full list. Next steps, in order of value:

1. Managed PostgreSQL and Redis with failover
2. Cancelling running jobs
3. Ageing, so that old Low priority jobs move up
4. Alerts for a growing backlog or a rising error rate
5. Server-side sessions that can be revoked one by one

## Project layout

| Path | Contents |
|---|---|
| `apps/api` | REST API, live updates, dispatcher and scheduler |
| `apps/worker` | Execution engine, job handlers and heartbeat |
| `apps/web` | React dashboard |
| `packages/shared` | Job states, event types, logging, environment loading |
| `packages/validation` | Zod schemas and the job type registry, used by every app |
| `packages/queue` | Queue configuration, dispatcher, scheduler and events |
| `packages/database` | Prisma schema, migrations and client |
| `tests` | Integration and browser tests |
| `scripts` | Demo, benchmark, trace and screenshot tools |
| `docker` | Dockerfiles and proxy configuration |

## Documentation

| Document | About |
|---|---|
| [Architecture](docs/architecture.md) | Components, decisions and their trade-offs |
| [Failure recovery](docs/failure-recovery.md) | Crashes, locks, retries and idempotency |
| [Job lifecycle](docs/job-lifecycle.md) | Statuses and who may change them |
| [Database design](docs/database-design.md) | Tables, indexes and reasons |
| [API](docs/api.md) | Endpoints, errors and live events |
| [Observability](docs/observability.md) | Metrics, logs, traces and error reports |
| [Benchmark report](docs/benchmark-report.md) | Method, results and limits |
| [Test report](docs/test-report.md) | What is tested, how, and what is not |
| [Deployment](docs/deployment.md) | Production setup |
| [Demo guide](docs/demo.md) | A guided tour |
