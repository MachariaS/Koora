# Changelog

All notable changes to Koora are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added
- Metric registry (`METRIC_FIELDS`) and `executeMetric()` in `@koora/analytics` — a
  Zod-validated, whitelisted query engine over Employee, PipelineRole, Application, and Offer.
- "Custom Metric Card" widget type backed by `CUSTOM_CARD_PRESETS` (Active Headcount, Headcount
  by Level, Avg Accepted Offer Salary, Hires Last 30 Days), wired into the dashboard widget grid.
- `.env.example` for `apps/web` and `apps/worker`.

## [0.1.0] — Phase 1

### Added
- Monorepo scaffold (Turborepo + pnpm workspaces): `apps/web`, `apps/worker`,
  `packages/db`, `packages/analytics`, `packages/connectors`, `packages/ai`.
- Clerk authentication with auto-provisioned `User`/`Organisation` records on first login.
- Data source connectors: CSV/XLSX upload, Greenhouse (API key), Google Sheets (OAuth).
- AI-assisted column mapping for imports (Groq → Gemini → Ollama fallback chain via `packages/ai`).
- Import pipeline (BullMQ): upload → parse → map → confirm → process, with per-row error logging.
- Analytics dashboard: headcount, hires, attrition, time-to-fill, offer acceptance, pipeline
  funnel, department/location/level breakdowns, hires-vs-attrition trend.
- Configurable dashboard grid (drag/resize widgets, per-widget config, multi-dashboard support,
  autosaved layouts).
- Prisma schema + seed script (1 org, 1 user, 50 employees, 9 pipeline roles, 26 applications,
  5 offers across 5 departments).
- `error.tsx` and `loading.tsx` boundaries for the authenticated app routes.
- Zod request validation on data-mutating API routes.
