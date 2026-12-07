# syntax=docker/dockerfile:1.7
# realtime service. Build context: repo root.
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
RUN --mount=type=cache,id=pnpm,target=/pnpm/store pnpm --filter realtime deploy --prod /out

FROM ${NODE_IMAGE} AS runtime
RUN apk add --no-cache tzdata
ENV NODE_ENV=production TZ=Asia/Colombo PATH=/app/node_modules/.bin:$PATH
WORKDIR /app
COPY --from=build --chown=node:node /out ./
USER node
EXPOSE 4000
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:4000/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["tsx", "src/index.ts"]
