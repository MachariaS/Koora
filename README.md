# Koora — People Analytics Platform

Koora is a people analytics platform for HR directors and CHROs. It connects to every HR data source you use — CSV uploads, Greenhouse, BambooHR, Google Sheets — and turns scattered people data into an analytics canvas your team actually uses, powered by free AI inference.

---

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend | Next.js 15 (App Router), React 18, Tailwind CSS |
| Auth | Clerk (email + social login) |
| Background jobs | BullMQ + Redis |
| Database | PostgreSQL via Prisma ORM |
| AI inference | Groq (primary) → Gemini (fallback) → Ollama (enterprise) |
| Monorepo | Turborepo + pnpm workspaces |
| Local infra | Docker Compose (Postgres + Redis) |

---

## Project structure

```
apps/
  web/              # Next.js frontend + API routes
  worker/           # BullMQ background job processor
packages/
  ai/               # Provider-agnostic AI layer (Groq / Gemini / Ollama)
  analytics/        # KPI and metric query functions
  connectors/       # Data source adapters (Greenhouse, Google Sheets)
  db/               # Prisma schema, client, and migrations
  types/            # Shared TypeScript types
  ui/               # Shared UI components
docker-compose.yml  # PostgreSQL + Redis for local development
scripts/
  test-ai.ts        # AI provider smoke test
```

---

## Local development setup

### Prerequisites

- Node.js 20+
- pnpm 9+
- Docker Desktop

### 1. Install dependencies

```bash
pnpm install
```

### 2. Start the database and cache

```bash
docker compose up -d
```

### 3. Push the database schema

```bash
pnpm --filter @talent-analytics/db run push
```

### 4. Set environment variables

Copy the example and fill in real values (see [Configuration](#configuration) below):

```bash
# The repo ships with .env, apps/web/.env.local, and apps/worker/.env
# Edit each one with your real keys — placeholders are clearly marked
```

### 5. Start everything

```bash
pnpm dev
```

This runs the web app and worker together via Turborepo.

| Service | URL |
|---------|-----|
| Web app | http://localhost:3000 |
| Dashboard | http://localhost:3000/dashboard |
| Data Sources | http://localhost:3000/data-sources |
| Imports | http://localhost:3000/imports |
| Account | http://localhost:3000/profile |
| API health | http://localhost:3000/api/health |
| PostgreSQL | `localhost:5432` — db: `talent_analytics`, user/pass: `postgres` |
| Redis | `localhost:6379` |

---

## Configuration

All secrets live in environment files. The table below shows every key, where to get it, and which file it belongs in.

### `apps/web/.env.local`

| Variable | Where to get it | Required |
|----------|----------------|----------|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` | Clerk Dashboard → API Keys | ✅ |
| `CLERK_SECRET_KEY` | Clerk Dashboard → API Keys | ✅ |
| `CLERK_WEBHOOK_SECRET` | Clerk Dashboard → Webhooks (production only) | Production |
| `DATABASE_URL` | Docker Compose default: `postgresql://postgres:postgres@localhost:5432/talent_analytics` | ✅ |
| `REDIS_URL` | Docker Compose default: `redis://localhost:6379` | ✅ |
| `GOOGLE_CLIENT_ID` | Google Cloud Console → APIs & Services → Credentials | For Google Sheets |
| `GOOGLE_CLIENT_SECRET` | Google Cloud Console → APIs & Services → Credentials | For Google Sheets |
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` in dev | ✅ |
| `AI_PROVIDER` | `groq` \| `gemini` \| `ollama` (default: `groq`) | ✅ |
| `GROQ_API_KEY` | [console.groq.com](https://console.groq.com) — free, no card | ✅ |
| `GEMINI_API_KEY` | [ai.google.dev](https://ai.google.dev) — free tier | Optional |
| `OLLAMA_BASE_URL` | `http://localhost:11434/v1` when running locally | If using Ollama |
| `OLLAMA_MODEL` | `llama3.2` (8GB RAM) or `llama3.1` (16GB+) | If using Ollama |
| `OLLAMA_FAST_MODEL` | `llama3.2:1b` (8GB RAM) or `llama3.2` (16GB+) | If using Ollama |

### `apps/worker/.env`

Same AI and database keys as above. The worker does not need Clerk or Google OAuth keys.

---

## AI layer

Koora uses a provider-agnostic AI layer (`packages/ai`) built on the OpenAI SDK. Switching providers is one env var — zero code changes.

```bash
AI_PROVIDER=groq    # default — free, 30 RPM, fast LPU inference
AI_PROVIDER=gemini  # fallback — free, 10 RPM, 1M token context
AI_PROVIDER=ollama  # enterprise — self-hosted, no rate limits, data stays local
```

**Automatic fallback:** When using Groq, if a rate limit (429) is hit the request automatically retries on Gemini. On Ollama there is no fallback (enterprise deployments are assumed to have capacity).

### AI use cases

| Feature | Where | Model tier |
|---------|-------|-----------|
| Column mapping (CSV/XLSX import) | Worker job | Fast (1B–8B) |
| Copilot chat on dashboard | `/api/copilot` SSE stream | Default (8B–70B) |

### Free tier capacity (monthly)

| Provider | Requests/day | Estimated Koora capacity |
|----------|-------------|--------------------------|
| Groq | 14,400 | ~86,000 imports/month at 5 cols each |
| Gemini | 250 (fallback only) | Handles ~5% Groq overflow comfortably |

### Ollama models for Apple Silicon

| RAM | Recommended OLLAMA_MODEL | Recommended OLLAMA_FAST_MODEL |
|-----|--------------------------|-------------------------------|
| 8 GB | `llama3.2` (3B, ~2 GB) | `llama3.2:1b` (~0.7 GB) |
| 16 GB | `llama3.1` (8B, ~5 GB) | `llama3.2` (3B) |
| 32 GB+ | `llama3.3` (70B, ~43 GB) | `llama3.1` (8B) |

```bash
# Install Ollama
brew install ollama

# Start the server (keep this terminal open)
ollama serve

# Pull models (in a second terminal)
ollama pull llama3.2
ollama pull llama3.2:1b

# Test all three providers
AI_PROVIDER=groq   pnpm test:ai
AI_PROVIDER=gemini pnpm test:ai
AI_PROVIDER=ollama pnpm test:ai
```

---

## Data connectors

| Connector | How it connects | Status |
|-----------|----------------|--------|
| CSV / XLSX upload | File upload in the UI | ✅ Live |
| Greenhouse | API key (user provides their own) | ✅ Live |
| Google Sheets | OAuth 2.0 (Google Cloud Console credentials required) | ✅ Live |
| BambooHR | API key | Planned |
| Lever | API key | Planned |
| Workday | Enterprise SOAP/REST | Planned |

### Google Sheets setup (one-time)

1. [console.cloud.google.com](https://console.cloud.google.com) → create project → enable **Google Sheets API**
2. **APIs & Services → Credentials → Create OAuth 2.0 Client ID** (Web application)
3. Authorised redirect URI: `http://localhost:3000/api/connectors/google/callback`
4. Copy Client ID + Secret into `apps/web/.env.local`
5. **OAuth consent screen** → add your email as a test user

---

## Authentication (Clerk)

Sign-up, sign-in, and session management are handled by [Clerk](https://clerk.com).

- Email/password login works out of the box
- **Google social login**: Clerk Dashboard → User & Authentication → Social Connections → enable Google → paste your Google OAuth credentials
- **Local dev**: user records are auto-created in the DB on first login (no webhook needed)
- **Production webhook**: Clerk Dashboard → Webhooks → Add Endpoint → `https://your-domain.com/api/webhooks/clerk` → event: `user.created` → copy signing secret to `CLERK_WEBHOOK_SECRET`

---

## Database

Prisma ORM with PostgreSQL. Schema lives at `packages/db/prisma/schema.prisma`.

```bash
# Sync schema to local DB (dev)
pnpm --filter @talent-analytics/db run push

# Generate Prisma client after schema changes
pnpm --filter @talent-analytics/db run generate

# Seed with sample data
pnpm --filter @talent-analytics/db run seed
```

---

## Background worker

The worker (`apps/worker`) processes BullMQ jobs:

| Job | Trigger | What it does |
|-----|---------|-------------|
| `parseImport` | File upload | Parses CSV/XLSX, AI column mapping |
| `processImport` | User confirms mapping | Upserts employee records |
| `connectorSync` | Manual or scheduled | Pulls data from Greenhouse / Google Sheets |

```bash
# Run worker in dev (auto-restarts on file changes)
pnpm --filter worker dev
```

---

## Deployment checklist

Before going to production:

- [ ] Set real `DATABASE_URL` (Supabase / Neon / Railway)
- [ ] Set real `REDIS_URL` (Upstash / Railway)
- [ ] Set `NEXT_PUBLIC_APP_URL` to your production domain
- [ ] Register Clerk production webhook at `https://your-domain.com/api/webhooks/clerk`
- [ ] Add production redirect URI to Google Cloud Console OAuth client
- [ ] Set `NODE_ENV=production`
- [ ] Run `pnpm build` and confirm no type errors
