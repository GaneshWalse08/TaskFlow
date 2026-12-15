# Builds the API, the workers and the database migration from shared layers.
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
RUN npm ci --no-audit --no-fund \
  -w @taskflow/api -w @taskflow/worker -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database
COPY packages packages
COPY scripts scripts
COPY apps/api apps/api
COPY apps/worker apps/worker
RUN npm run db:generate && npm run build -w @taskflow/api && npm run build -w @taskflow/worker

# One-off container that applies database migrations.
FROM build AS migrate
USER node
CMD ["npm", "run", "migrate:deploy", "-w", "@taskflow/database"]

# Omitting optional and peer packages leaves out the Prisma CLI.
FROM manifests AS api-deps
RUN npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts --no-audit --no-fund \
  -w @taskflow/api -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database

# sharp's native libraries are optional packages, so they are kept here.
FROM manifests AS worker-deps
RUN npm ci --omit=dev --omit=peer --ignore-scripts --no-audit --no-fund \
  -w @taskflow/worker -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database

# In both images node runs as PID 1, so it receives SIGTERM directly.
FROM node:24-alpine AS api
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY --from=api-deps /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/package.json ./
COPY --from=build /app/apps/api/dist ./dist
USER node
EXPOSE 4000
CMD ["node", "--enable-source-maps", "dist/server.js"]

FROM node:24-alpine AS worker
ENV NODE_ENV=production
WORKDIR /app/apps/worker
COPY --from=worker-deps /app/node_modules /app/node_modules
COPY --from=build /app/apps/worker/package.json ./
COPY --from=build /app/apps/worker/dist ./dist
USER node
CMD ["node", "--enable-source-maps", "dist/worker.js"]
