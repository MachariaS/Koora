# Talent Analytics

Talent Analytics is a Next.js-based platform for HR and senior leadership teams to understand the full people journey, from first candidate interaction to exit.

## What this starter includes

This is the **foundation step** of the platform. It includes:

- a monorepo structure
- a Next.js web app
- a worker service for background jobs
- shared packages for database, UI, analytics, types, and connectors
- Docker Compose for PostgreSQL and Redis
- starter documentation

## Why the project is structured this way

Think of the platform as four parts:

1. **Web app**: the screens users interact with
2. **API layer**: endpoints used by the web app
3. **Database and cache**: PostgreSQL and Redis
4. **Worker**: background processing for imports and analytics jobs

## Tech stack

- Next.js
- React
- TypeScript
- Tailwind CSS
- PostgreSQL
- Redis
- Prisma
- BullMQ
- Docker Compose
- Turborepo
- pnpm

## Project structure

```text
apps/
  web/           # Next.js frontend and API routes
  worker/        # background jobs and scheduled tasks
packages/
  db/            # database schema and helpers
  types/         # shared TypeScript types
  ui/            # shared UI building blocks
  analytics/     # KPI and metric logic
  connectors/    # source connectors and parsers
infrastructure/
  docker-compose.yml
docs/
  architecture.md
  getting-started.md
```

## Getting started

1. Copy the environment file:

```bash
cp .env.example .env
```

2. Start the local infrastructure:

```bash
docker compose -f infrastructure/docker-compose.yml up -d
```

3. Install dependencies:

```bash
pnpm install
```

4. Start development:

```bash
pnpm dev
```

This will run the web app and worker together.

## Current pages

- `/` → platform overview
- `/dashboard` → dashboard shell
- `/data-sources` → source connections placeholder
- `/imports` → import history placeholder
- `/api/health` → simple API health check

## What comes next

The next build step should be:

- set up the first database tables
- add file upload handling
- create import history records
- parse CSV/Excel files
- build a mapping screen

## Documentation

See the `docs` folder for:

- architecture overview
- getting started guide

