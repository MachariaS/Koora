# Koora — People Analytics Platform

Koora is a people analytics platform for HR teams and leadership at small and mid-sized companies. Connect your HR data (CSV/XLSX uploads, Google Sheets, Greenhouse, Airtable), let AI map messy columns, and get a dashboard of headcount, hiring and attrition you can question in plain English.

**Live:** [koorahr.me](https://koorahr.me) · **Status:** early access, not yet charging · **Privacy:** [koorahr.me/privacy](https://koorahr.me/privacy)

> 📘 **Start here:** [docs/koorahr-overview.md](docs/koorahr-overview.md) is the single reference: product requirements, live features, stack, infrastructure and costs, documentation status, launch checklist and roadmap.

---

## What's live

- **Data sources:** CSV upload up to 50 MB and Excel up to 10 MB, straight to storage, Google Sheets, Greenhouse, Airtable. Rename, download as CSV, sync, or delete any source.
- **Import pipeline:** column detection → AI-suggested mapping → review → background import with a per-row error log.
- **Dashboards:** KPIs (headcount, hires, attrition, time to fill, offer acceptance), charts, drag-and-resize canvas, templates, date filters, Custom Metric Cards.
- **AI:** Ask Koora chat, Explain/Suggest on metric cards, AI column mapping, weekly anomaly scan.

Coming next: BambooHR, scheduled syncs, team roles, exports, billing. See the [roadmap](docs/roadmap.md).

---

## Tech stack

| Layer | Technology |
|-------|-----------|
| Frontend + API | Next.js 15 (App Router), React 18, Tailwind CSS, Recharts |
| Auth | Clerk (email + Google sign-in) |
| Background jobs | BullMQ + Redis |
| Database | PostgreSQL via Prisma ORM |
| File storage | Local disk in dev; Cloudflare R2 (S3-compatible) in production |
| AI inference | Groq (primary) → Gemini (fallback) → Ollama (self-hosted) |
| Monorepo | Turborepo + pnpm workspaces |
| Hosting | Vercel (web) · Heroku EU (worker, Postgres, Redis) · Cloudflare R2 (files) |
| Local infra | Docker Compose (Postgres + Redis) |

---

## Project structure

```
apps/
  web/              # Next.js frontend + API routes
  worker/           # BullMQ background job processor
packages/
  ai/               # Provider-agnostic AI layer (Groq / Gemini / Ollama)
  analytics/        # Metric registry, query engine, insights
  connectors/       # Data source adapters (Greenhouse, Google Sheets, Airtable)
  db/               # Prisma schema, client, and seed
  storage/          # Import file storage (local disk or S3/R2)
  types/            # Shared TypeScript types
  ui/               # Shared UI components
docs/               # Overview, architecture, deployment, roadmap
docker-compose.yml  # PostgreSQL + Redis for local development
scripts/
  test-ai.ts        # AI provider smoke test
```

---

## Local development setup

### Prerequisites

- Node.js 22+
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
pnpm --filter @koora/db run push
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
| `NEXT_PUBLIC_APP_URL` | `http://localhost:3000` in dev; `https://koorahr.me` in production | ✅ |
| `CREDENTIALS_KEYS` | `1:` followed by the output of `openssl rand -base64 32`; same value in web and worker | ✅ |
| `REDIS_TLS_INSECURE` | `true` for Heroku Key-Value Store | Production |
| `STORAGE_DRIVER` | `local` (default) or `s3` | Production: `s3` |
| `S3_BUCKET_NAME`, `AWS_REGION`, `S3_ENDPOINT`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | Cloudflare R2 → bucket + API token (Object Read & Write). `AWS_REGION=auto` for R2 | When `STORAGE_DRIVER=s3` |
| `AI_PROVIDER` | `groq` \| `gemini` \| `ollama` (default: `groq`) | ✅ |
| `GROQ_API_KEY` | [console.groq.com](https://console.groq.com) — free, no card | ✅ |
| `GEMINI_API_KEY` | [ai.google.dev](https://ai.google.dev) — free tier | Optional |
| `GEMINI_ALLOW_CUSTOMER_DATA` | `false` (default). `true` only on a paid Gemini plan; otherwise prompts with customer data never go to Gemini | Optional |
| `AI_LOG_PROMPTS` | `true` logs each prompt as sent, after redaction. Local debugging only | Optional |
| `OLLAMA_BASE_URL` | `http://localhost:11434/v1` when running locally | If using Ollama |
| `OLLAMA_MODEL` | `llama3.2` (8GB RAM) or `llama3.1` (16GB+) | If using Ollama |
| `OLLAMA_FAST_MODEL` | `llama3.2:1b` (8GB RAM) or `llama3.2` (16GB+) | If using Ollama |

### `apps/worker/.env`

The same database, Redis, storage and AI keys as above, plus `CREDENTIALS_KEYS`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` and `NEXT_PUBLIC_APP_URL`: the worker refreshes Google tokens when it syncs Google Sheets. It does not need Clerk keys.

`STORAGE_DRIVER` must match the web app. `local` only works when both run on the same machine.

---

## AI layer

Koora uses a provider-agnostic AI layer (`packages/ai`) built on the OpenAI SDK. Switching providers is one env var — zero code changes.

```bash
AI_PROVIDER=groq    # default — free, 30 RPM, fast LPU inference
AI_PROVIDER=gemini  # fallback — free, 10 RPM, 1M token context
AI_PROVIDER=ollama  # enterprise — self-hosted, no rate limits, data stays local
```

**Privacy layer.** Before a prompt with customer data leaves Koora, `createRedactor()` in
`packages/ai/src/privacy.ts` swaps names, emails, phone numbers and record IDs for tokens such as
`[PERSON_1]`, and `restore()` puts the real values back in the reply. Such prompts never fall back
to the Gemini free tier: `callWithFallback` treats every prompt as customer data unless told
otherwise, and `getAIClient({ containsCustomerData: true })` uses Groq when `AI_PROVIDER=gemini`.

**Automatic fallback:** When using Groq, if a rate limit (429) is hit the request automatically retries on Gemini. On Ollama there is no fallback (enterprise deployments are assumed to have capacity).

### AI use cases

| Feature | Where | Model tier |
|---------|-------|-----------|
| Column mapping (CSV/XLSX import) | Worker job | Fast (1B–8B) |
| Copilot chat on dashboard | `/api/copilot` SSE stream | Default (8B–70B) |
| Explain / Suggest on metric cards | `/api/insights` | Default |
| Weekly anomaly scan | Worker job, Mondays 06:00 | Default |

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
| Google Sheets | OAuth 2.0, read-only; paste up to 10 sheet links, then choose tabs | ✅ Live |
| Airtable | Personal access token; pick a base, then choose tables | ✅ Live |
| BambooHR | Subdomain + API key | Planned |
| Lever | OAuth 2.0 | Planned |
| Workday | RaaS API | Planned |

### Google Sheets setup (one-time)

1. [console.cloud.google.com](https://console.cloud.google.com) → create project → enable **Google Sheets API**
2. **APIs & Services → Credentials → Create OAuth 2.0 Client ID** (Web application)
3. Authorised redirect URIs: `http://localhost:3000/api/connectors/google/callback` (dev) and `https://koorahr.me/api/connectors/google/callback` (production)
4. Copy Client ID + Secret into `apps/web/.env.local` and `apps/worker/.env`
5. **Google Auth Platform → Audience** → add testers' emails as test users while the app is unverified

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
pnpm --filter @koora/db run push

# Generate Prisma client after schema changes
pnpm --filter @koora/db run generate

# Seed with sample data
pnpm --filter @koora/db run seed
```

---

## Background worker

The worker (`apps/worker`) processes BullMQ jobs:

| Job | Trigger | What it does |
|-----|---------|-------------|
| `parseImport` | File upload | Parses CSV/XLSX, AI column mapping |
| `detectColumns` | Connector connected | Reads columns and sample rows from a connected source |
| `processImport` | User confirms mapping | Upserts employee records |
| `connectorSync` | User clicks Sync | Pulls data from Greenhouse / Google Sheets / Airtable |
| `anomalyScan` | Every Monday 06:00 | Detects unusual metric changes (logged only for now) |

```bash
# Run worker in dev (auto-restarts on file changes)
pnpm --filter worker dev
```

---

## Deployment

Web on Vercel; worker, Postgres and Redis on Heroku; import files on Cloudflare R2. All in Europe (Dublin).

```bash
git push origin staging                 # save work
git push origin staging:production      # deploy web (Vercel builds the production branch)
git push heroku staging:main            # deploy worker (Heroku builds from heroku.yml)
```

See [docs/deployment.md](docs/deployment.md) for the accounts needed and step-by-step setup.

## Roadmap

Planned features, including employee feedback surveys and organisation health, are in [docs/roadmap.md](docs/roadmap.md). The open launch checklist is in [docs/koorahr-overview.md](docs/koorahr-overview.md#9-launch-checklist-open-items).

## Documentation

| Document | What's in it |
|---|---|
| [docs/koorahr-overview.md](docs/koorahr-overview.md) | Everything in one place: PRD, features, stack, costs, status, roadmap |
| [docs/architecture.md](docs/architecture.md) | How the web app, worker and database fit together |
| [docs/getting-started.md](docs/getting-started.md) | Short orientation for new developers |
| [docs/deployment.md](docs/deployment.md) | Hosting setup and costs |
| [docs/roadmap.md](docs/roadmap.md) | Planned features in priority order |
| [packages/ai/README.md](packages/ai/README.md) | The AI provider layer |
| [CHANGELOG.md](CHANGELOG.md) | Release history |
