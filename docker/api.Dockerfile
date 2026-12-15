FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/validation/package.json packages/validation/
COPY packages/queue/package.json packages/queue/
COPY packages/database/package.json packages/database/prisma.config.ts packages/database/
COPY packages/database/prisma packages/database/prisma
RUN npm ci -w @taskflow/api -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database --no-audit --no-fund
COPY packages packages
COPY apps/api apps/api
RUN npm run db:generate && npm run build -w @taskflow/api

# One-off container that applies database migrations.
FROM build AS migrate
USER node
CMD ["npm", "run", "migrate:deploy", "-w", "@taskflow/database"]

FROM build AS production-deps
# Also omitting optional and peer packages leaves out the Prisma CLI and TypeScript.
RUN npm ci --omit=dev --omit=optional --omit=peer --ignore-scripts -w @taskflow/api -w @taskflow/shared -w @taskflow/validation -w @taskflow/queue -w @taskflow/database --no-audit --no-fund

FROM node:24-alpine AS api
ENV NODE_ENV=production
WORKDIR /app/apps/api
COPY --from=production-deps /app/node_modules /app/node_modules
COPY --from=build /app/apps/api/package.json ./
COPY --from=build /app/apps/api/dist ./dist
USER node
EXPOSE 4000
# node runs as PID 1 so it receives SIGTERM directly and can shut down cleanly.
CMD ["node", "--enable-source-maps", "dist/server.js"]
