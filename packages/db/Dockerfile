# syntax=docker/dockerfile:1.7
# migrate: roles, migrations and seed (one-shot). Build context: repo root.
ARG NODE_IMAGE=node:22.23.5-alpine

FROM ${NODE_IMAGE} AS base
ENV PNPM_HOME=/pnpm PATH=/pnpm:$PATH CI=1
RUN corepack enable && corepack prepare pnpm@9.15.4 --activate
WORKDIR /repo

FROM base AS fetch
COPY pnpm-lock.yaml pnpm-workspace.yaml .npmrc ./
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm fetch

FROM fetch AS build
COPY . .
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm install --offline --frozen-lockfile
# Production dependencies only, with workspace packages copied in.
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter @pos/db deploy --prod /out

FROM ${NODE_IMAGE} AS runtime
RUN apk add --no-cache tzdata
ENV NODE_ENV=production TZ=Asia/Colombo PATH=/app/node_modules/.bin:$PATH
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
CMD ["sh", "-c", "tsx src/cli/migrate.ts && tsx src/cli/seed.ts"]
