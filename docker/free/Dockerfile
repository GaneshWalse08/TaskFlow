# TaskFlow in one container, for free hosting plans that allow a single service.
# PostgreSQL runs elsewhere. See docs/deploy-free.md.
FROM node:24-alpine AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/worker/package.json apps/worker/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/validation/package.json packages/validation/
COPY packages/queue/package.json packages/queue/
COPY packages/database/package.json packages/database/

FROM manifests AS build
COPY packages/database/prisma.config.js packages/database/generate.js packages/database/
COPY packages/database/prisma packages/database/prisma
RUN npm ci --no-audit --no-fund
COPY packages packages
COPY scripts scripts
COPY apps apps
RUN npm run db:generate && npm run build

FROM manifests AS dependencies
RUN npm ci --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund \
  -w @taskflow/api -w @taskflow/worker -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database

FROM node:24-alpine
RUN apk add --no-cache nginx redis
WORKDIR /app
COPY --from=dependencies /app/node_modules node_modules
COPY --from=build /app/apps/api/package.json apps/api/
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/worker/package.json apps/worker/
COPY --from=build /app/apps/worker/dist apps/worker/dist
COPY --from=build /app/apps/web/dist web
COPY docker/free/start.js docker/free/nginx.conf ./
# Sized for 512 MB of memory and a database that allows about 15 connections.
ENV NODE_ENV=production \
    ENVIRONMENT_NAME="live demo" \
    REDIS_URL=redis://127.0.0.1:6379 \
    TRUST_PROXY_HOPS=1 \
    DATABASE_POOL_SIZE=5 \
    DATABASE_CONNECT_TIMEOUT_MS=30000 \
    SCHEDULER_INTERVAL_MS=5000 \
    WORKER_PRIORITY_CONCURRENCY=1 \
    WORKER_STANDARD_CONCURRENCY=2 \
    WORKER_SHUTDOWN_GRACE_MS=10000 \
    BCRYPT_ROUNDS=10 \
    HTTP_JOBS_PER_MINUTE=20 \
    MAX_PENDING_JOBS_PER_USER=200 \
    MAX_PENDING_JOBS_TOTAL=2000 \
    MAX_SCHEDULES_PER_USER=10 \
    MAX_FILE_BYTES=2097152 \
    MAX_STORAGE_BYTES_PER_USER=10485760
# Saves compiled code in the image, which shortens a cold start. The API stops at once: it has no settings here.
ENV NODE_COMPILE_CACHE=/app/compile-cache
RUN (cd apps/api && node dist/server.js; cd ../worker && node dist/worker.js; true) >/dev/null 2>&1 && test -d $NODE_COMPILE_CACHE && chown -R node $NODE_COMPILE_CACHE
USER node
EXPOSE 10000
CMD ["node", "start.js"]
