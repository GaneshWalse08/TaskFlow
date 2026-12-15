# Deployment

TaskFlow runs on one Linux server with Docker. The production setup is the development setup plus [`docker-compose.prod.yml`](../docker-compose.prod.yml), which changes the following:

| Change | Why |
|---|---|
| Caddy in front, with automatic HTTPS certificates | Session cookies must not travel unencrypted |
| Only ports 80 and 443 are open | PostgreSQL and Redis cannot be reached from outside |
| Redis needs a password | Second layer if another container on the network is compromised |
| API, worker and web containers have a read-only file system and no Linux capabilities | Limits what an attacker could do inside one |
| Memory limits and log rotation | One container cannot take the whole server or fill its disk |

## First deployment

You need a server with Docker Compose 2.24 or later, 2 CPUs, 4 GB of memory, and a domain name that points to it.

1. Get the code and create `.env` with random secrets:

   ```sh
   git clone https://github.com/GaneshWalse08/TaskFlow.git
   cd TaskFlow
   docker run --rm -u "$(id -u):$(id -g)" -v "$PWD":/app -w /app node:24-alpine node scripts/setup-env.mjs
   ```

2. Set your domain at the end of `.env`:

   ```sh
   DOMAIN=taskflow.example.com
   ```

3. Start everything:

   ```sh
   docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build --wait proxy worker
   ```

Database migrations run by themselves before the API and the workers start. To avoid typing both files every time, add `COMPOSE_FILE=docker-compose.yml:docker-compose.prod.yml` to `.env`. The commands below assume that you did.

To try the production setup on your own computer, use `DOMAIN=localhost`. Caddy then signs its own certificate, so the browser shows a warning.

## Settings

All settings are in `.env`, and [`.env.example`](../.env.example) explains each one. These matter most in production:

| Setting | Default | Notes |
|---|---|---|
| `DOMAIN` | none | Required |
| `JWT_SECRET`, `POSTGRES_PASSWORD`, `REDIS_PASSWORD` | random | Changing `JWT_SECRET` signs everybody out. The PostgreSQL password is set when the database is first created; later changes must also be made in the database. |
| `WORKER_REPLICAS` | 2 | Number of worker containers |
| `WORKER_PRIORITY_CONCURRENCY`, `WORKER_STANDARD_CONCURRENCY` | 2, 3 | Jobs each worker runs at once |
| `POSTGRES_MAX_CONNECTIONS` | 100 | Each worker uses its slots + 4, each API process up to 10 |
| `MAX_PENDING_JOBS_PER_USER`, `MAX_PENDING_JOBS_TOTAL` | 1,000 and 50,000 | Protect the queue from growing without limit |

`COOKIE_SECURE` is always on in production.

## Updating

```sh
git pull
docker compose up -d --build
```

Workers get 30 seconds to finish their jobs. Unfinished jobs return to the queue without losing an attempt. The API is unavailable for a few seconds; pages reconnect by themselves.

Migrations run before the new version starts, while the old one may still be running. A migration that removes or renames something therefore needs two releases.

## Scaling

- **Workers:** raise `WORKER_REPLICAS`, then run `docker compose up -d`. The [benchmark report](benchmark-report.md) shows what to expect. Workers can also run on other servers: they need only `DATABASE_URL` and `REDIS_URL`, over a private network.
- **API:** `docker compose up -d --scale api=2`. nginx shares requests between the processes, and live updates work with any number of them.
- **PostgreSQL and Redis** run as single instances. See the limitations below.

## Backups

PostgreSQL holds everything that cannot be recreated, including uploaded files. Redis does not need a backup: the API rebuilds the queues from PostgreSQL.

```sh
# Back up
docker compose exec -T postgres sh -c 'pg_dump -U $POSTGRES_USER -Fc $POSTGRES_DB' > taskflow.dump

# Restore into an existing installation. This replaces its data.
docker compose stop api worker
docker compose exec -T postgres sh -c 'pg_restore -U $POSTGRES_USER -d $POSTGRES_DB --clean --if-exists' < taskflow.dump
docker compose start api worker
```

Keep `.env` in a safe place as well.

## Monitoring

- `https://<domain>/health/ready` returns 503 when PostgreSQL or Redis is down. Point an uptime monitor at it.
- `docker compose ps` shows the health of each container.
- The **Errors** page lists unexpected errors from every service. It is for administrators: `docker compose run --rm migrate npx tsx scripts/make-admin.ts you@example.com`.
- [Observability](observability.md) explains logs and traces.

## Limitations

- One server is a single point of failure. A managed PostgreSQL and Redis with failover would be the first improvement; the applications only need different URLs.
- An update interrupts the API for a few seconds.
- Nothing sends alerts by itself.
- Secrets are in `.env` on the server. A larger team should use a secret manager.
