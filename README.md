# TaskFlow

A distributed job scheduling and processing platform. Users submit background jobs to run now, later or on a schedule. Independent worker processes execute them, and a web dashboard shows what happened.

## Status

| Phase | State |
|---|---|
| 1. Foundation and infrastructure | Implemented and tested |
| 2. Authentication and database | Implemented and tested |
| 3. Core job management | Implemented and tested |
| 4. Redis and BullMQ queues | Implemented and tested |
| 5. Distributed workers | Implemented and tested |
| 6. Failure recovery | Implemented and tested |
| 7. Scheduling | Implemented and tested |
| 8. Dashboard | Implemented; pages checked in a browser, no automated browser tests yet (Phase 11) |
| 9. Real-time updates | Implemented and tested |
| 10-12. Further analytics and observability, benchmarks, deployment | Not started |

Jobs run now, at a chosen time, or on a cron schedule, on two or more independent workers with retries, timeouts and crash recovery. The dashboard covers jobs, schedules, workers, queues, history and basic analytics, and updates without a page refresh.

## Quick start

Requires Node.js 24.11 or later and Docker.

```sh
npm install
npm run setup               # creates .env with random secrets
docker compose up --build   # builds and starts everything
```

Open <http://localhost:8080> and create an account. The API documentation is at <http://localhost:8080/api/docs/>.

### Developing on the host

```sh
npm run infra        # PostgreSQL and Redis only
npm run db:migrate
npm run dev          # API on :4000, one worker, and web on :5173, with live reload
```

If the full Docker stack is also running, its workers share the same queues and will take some of the jobs. Stop them with `docker compose stop api worker web`.

Redis uses host port 6380 so it can run next to another Redis. Ports are set in `.env`.

## Commands

| Command | Purpose |
|---|---|
| `npm run check` | Type check, lint and all tests |
| `npm run test:unit` | Unit tests; nothing else needs to be running |
| `npm run test:integration` | API tests against real PostgreSQL and Redis (needs `npm run infra`) |
| `npm run db:migrate:dev -- --name <name>` | Create a migration after changing the schema |
| `npm run demo:crash` | Kill a worker mid-job on the Docker stack and watch another recover it |
| `npm run make-admin -- <email>` | Give a user the admin role |

Integration tests create and use a separate `taskflow_test` database and Redis index 15, so development data is untouched.

### More workers

```sh
docker compose up -d --scale worker=4
```

Each worker runs 5 jobs at once by default: 2 slots for Critical and High priority, 3 for Normal and Low. Change this in `.env`.

## Layout

| Path | Contents |
|---|---|
| `apps/api` | Express REST API, live updates, and the scheduler |
| `apps/worker` | Worker process: execution engine, job handlers, heartbeat |
| `apps/web` | React dashboard |
| `packages/shared` | Job states, event types, constants, logging, environment loading |
| `packages/validation` | Zod schemas and the job type registry |
| `packages/queue` | Queue configuration, producer, dispatcher, scheduler and events |
| `packages/database` | Prisma schema, migrations and client |
| `tests/integration` | API, queue, scheduler, live update, worker and crash tests |
| `docker` | Dockerfiles and nginx configuration |

## Documentation

- [Architecture](docs/architecture.md)
- [Database design](docs/database-design.md)
- [Job lifecycle](docs/job-lifecycle.md)
- [Failure recovery](docs/failure-recovery.md)
- [API](docs/api.md)
