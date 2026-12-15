# TaskFlow

A distributed job scheduling and processing platform. Users submit background jobs to run now, later or on a schedule. Independent worker processes execute them, and a web dashboard shows what happened.

## Status

| Phase | State |
|---|---|
| 1. Foundation and infrastructure | Implemented and tested |
| 2. Authentication and database | Implemented and tested |
| 3. Core job management | Implemented and tested |
| 4. Redis and BullMQ queues | Implemented and tested |
| 5. Distributed workers | Not started |
| 6. Failure recovery | Not started |
| 7. Scheduling | Not started |
| 8-12. Dashboard, real-time, analytics, benchmarks, deployment | Not started |

**Jobs are queued but not executed yet.** They wait in Redis until the workers (Phase 5) exist. The web app is currently a service status page.

## Quick start

Requires Node.js 24.11 or later and Docker.

```sh
npm install
npm run setup               # creates .env with random secrets
docker compose up --build   # builds and starts everything
```

Open <http://localhost:8080> for the status page, or <http://localhost:8080/api/docs/> to try the API.

### Developing on the host

```sh
npm run infra        # PostgreSQL and Redis only
npm run db:migrate
npm run dev          # API on :4000, web on :5173 with live reload
```

Redis uses host port 6380 so it can run next to another Redis. Ports are set in `.env`.

## Commands

| Command | Purpose |
|---|---|
| `npm run check` | Type check, lint and all tests |
| `npm run test:unit` | Unit tests; nothing else needs to be running |
| `npm run test:integration` | API tests against real PostgreSQL and Redis (needs `npm run infra`) |
| `npm run db:migrate:dev -- --name <name>` | Create a migration after changing the schema |
| `npm run make-admin -- <email>` | Give a user the admin role |

Integration tests create and use a separate `taskflow_test` database and Redis index 15, so development data is untouched.

## Layout

| Path | Contents |
|---|---|
| `apps/api` | Express REST API |
| `apps/web` | React app |
| `packages/shared` | Job states, constants, logging, environment loading |
| `packages/validation` | Zod schemas and the job type registry |
| `packages/queue` | Queue configuration, producer and dispatcher |
| `packages/database` | Prisma schema, migrations and client |
| `tests/integration` | API and queue tests |
| `docker` | Dockerfiles and nginx configuration |

## Documentation

- [Architecture](docs/architecture.md)
- [Database design](docs/database-design.md)
- [Job lifecycle](docs/job-lifecycle.md)
- [API](docs/api.md)
