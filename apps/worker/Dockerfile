# Build from the monorepo root, not this directory:
#   docker build -f apps/worker/Dockerfile -t koora-worker .
#
# The worker's workspace packages (@koora/db, @koora/connectors, @koora/analytics,
# @platform/ai) ship as TypeScript source (package.json "main" points at src/index.ts),
# so the runtime image runs the worker with tsx rather than a compiled `node dist/`.

FROM node:22-alpine AS base
RUN apk add --no-cache libc6-compat openssl
RUN corepack enable && corepack prepare pnpm@9.12.0 --activate

# ── Prune the monorepo down to the worker's dependency graph ──────────────────
FROM base AS pruner
WORKDIR /app
COPY . .
RUN pnpm dlx turbo@^2.1.1 prune worker --docker

# ── Install dependencies and generate the Prisma client ───────────────────────
FROM base AS installer
WORKDIR /app
COPY --from=pruner /app/out/json/ .
COPY --from=pruner /app/out/pnpm-lock.yaml ./pnpm-lock.yaml
RUN pnpm install --frozen-lockfile

COPY --from=pruner /app/out/full/ .
RUN pnpm --filter @koora/db run generate

# ── Runtime ─────────────────────────────────────────────────────────────────
FROM base AS runner
RUN addgroup --system --gid 1001 nodejs && adduser --system --uid 1001 worker
WORKDIR /app
COPY --from=installer --chown=worker:nodejs /app .

USER worker
WORKDIR /app/apps/worker
ENV NODE_ENV=production

CMD ["node_modules/.bin/tsx", "src/index.ts"]
