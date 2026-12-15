FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json tsconfig.base.json ./
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/validation/package.json packages/validation/
RUN npm ci -w @taskflow/web -w @taskflow/shared -w @taskflow/validation --ignore-scripts --no-audit --no-fund
COPY packages/shared packages/shared
COPY packages/validation packages/validation
COPY apps/web apps/web
RUN npm run build -w @taskflow/web

FROM nginxinc/nginx-unprivileged:alpine
COPY docker/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
