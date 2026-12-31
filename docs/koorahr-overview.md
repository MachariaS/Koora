# Koorahr overview

The single reference for what Koora is, what's built, how it's built, and what comes next.

**Status as of 11 December 2026.** Live at [koorahr.me](https://koorahr.me). Early access: not yet charging customers.

Contents:
1. [Product requirements](#1-product-requirements)
2. [Features: what's live](#2-features-whats-live)
3. [Technology stack](#3-technology-stack)
4. [Infrastructure and costs](#4-infrastructure-and-costs)
5. [Data model](#5-data-model)
6. [Security and privacy](#6-security-and-privacy)
7. [Engineering health](#7-engineering-health)
8. [Documentation status](#8-documentation-status)
9. [Launch checklist: open items](#9-launch-checklist-open-items)
10. [Roadmap: planned, not built](#10-roadmap-planned-not-built)

---

## 1. Product requirements

### Problem
HR teams at small and mid-sized companies keep their people data in many places: spreadsheets, an applicant tracking system (ATS) such as Greenhouse, and sometimes an HR system such as BambooHR. Answering basic questions like "what is our attrition this quarter?" or "how long does it take us to fill a role?" means exporting, cleaning and joining files by hand. Most of these companies can't afford enterprise people analytics tools or a data analyst.

### Who it's for
| User | Needs |
|---|---|
| **HR lead / HR manager** (primary) | Connect data sources, import employee and recruiting data, fix messy columns, keep it up to date |
| **HR director / CHRO** | A dashboard of headcount, hiring and attrition they can trust and explain to leadership |
| **Leadership / founders** | Quick answers to workforce questions without learning a tool |

Initial market: East Africa, starting with Kenya, then other English-speaking markets.

### Goals
1. **Time to first dashboard under 10 minutes**: from sign-up to a useful dashboard, without help.
2. **No data cleaning skills needed**: AI maps messy spreadsheet columns to Koora's fields.
3. **Plain-English answers**: ask a question about the workforce and get an answer based on the organisation's real numbers.
4. **Cheap to run**: free-tier AI and hosting, so the product can be priced for smaller companies.

### Not goals (for now)
- Payroll, leave management or other HR system features. Koora reads from those systems; it doesn't replace them.
- Storing sensitive categories of data (health, religion, biometrics).
- Native mobile apps.

### Core user journey
1. Sign up (email or Google) → land on the dashboard.
2. Go to **Data Sources** and connect a source: upload a CSV/XLSX, paste a Google Sheet link, or enter a Greenhouse or Airtable key.
3. Koora detects the columns and the AI suggests how they map to Koora fields. The user reviews and confirms.
4. Rows import in the background, with a log of any rows that failed.
5. The dashboard fills with KPIs and charts. The user rearranges widgets, builds custom metric cards, and asks Ask Koora questions.

### Import fields
| Field | Required | Notes |
|---|---|---|
| Full name | ✅ | |
| Employee ID | | Used to match rows on re-import |
| Email | | |
| Department, job title, level, location | | |
| Employment type | | Full-time, Part-time, Contractor, Intern |
| Status | | Active, Inactive, On Leave |
| Start date, end date | | YYYY-MM-DD recommended |

### Success measures
- Share of sign-ups who complete a first import (activation).
- Time from sign-up to first dashboard.
- Share of AI column suggestions accepted without edits.
- Weekly active organisations.

---

## 2. Features: what's live

### Accounts and access
- Sign-up and sign-in with email or Google (Clerk). Users go straight to the dashboard after sign-in.
- An organisation and user record are created automatically on first sign-in.
- Profile page for account settings.
- Landing page at `/` (signed-in users see "Go to dashboard"); Koora logo in the app links home.

### Data sources
| Source | How it connects | Status |
|---|---|---|
| CSV / XLSX upload | File upload, up to 4 MB | ✅ Live |
| Google Sheets | Google sign-in (read-only); paste up to 10 sheet links, then choose tabs | ✅ Live (Google app verification pending, see §9) |
| Greenhouse | Harvest API key | ✅ Live |
| Airtable | Personal access token, pick a base, then choose tables | ✅ Live |
| Lever | OAuth 2.0 | ⏳ "Coming soon" in the app |
| BambooHR | Subdomain + API key | ⏳ "Coming soon" in the app |
| Workday | RaaS API | ⏳ "Coming soon" in the app |

For each connected source, users can **rename** it, **download its employees as CSV** (protected against spreadsheet formula injection), **sync** it manually, or **delete** it, optionally deleting the employee records it imported.

### Import pipeline
Upload → detect columns → AI suggests a mapping → user reviews → confirm → background processing → per-row error log. Runs as background jobs, so large files don't block the web app.

### Analytics and dashboards
- **KPIs:** headcount, hires, attrition, time to fill, offer acceptance rate.
- **Charts:** pipeline funnel, headcount trend, hires vs attrition, breakdowns by department, location and workforce mix.
- **Dashboard canvas:** drag-and-resize widgets, several dashboards per organisation, layouts saved automatically.
- **Templates:** Blank, Executive Overview, Recruitment Funnel, Workforce Analytics.
- **Date filters:** last 30 days, 90 days, 12 months.
- **Custom Metric Cards:** users build their own metric from approved fields across employees, open roles, applications and offers. Queries go through a whitelisted, validated query engine (`@koora/analytics`), never raw SQL.

### AI features
| Feature | What it does |
|---|---|
| AI column mapping | Suggests how imported columns map to Koora fields, from headers and a few sample values |
| Ask Koora | Chat assistant that answers questions using the organisation's live metrics |
| Card insights: Explain | Explains what a metric card shows and why it may have changed |
| Card insights: Suggest | Recommends metrics or actions |
| Weekly anomaly scan | Runs every Monday at 06:00 and detects unusual changes. Results only go to the server log for now |

### Legal
- Public privacy policy at [/privacy](https://koorahr.me/privacy), covering Google API Limited Use, AI providers, sub-processors, retention and user rights (GDPR, Kenya Data Protection Act 2019).

---

## 3. Technology stack

| Layer | Choice | Why |
|---|---|---|
| Web app and API | Next.js 15 (App Router), React 18, Tailwind CSS | UI and API routes in one app; server components keep data fetching simple |
| Authentication | Clerk 7 | Hosted sign-in with social login; free plan covers early growth |
| Database | PostgreSQL + Prisma 5 | Relational HR data (employees, roles, applications, offers); type-safe queries |
| Background jobs | BullMQ + Redis | Imports, syncs and scans run outside web requests, with retries |
| AI | `packages/ai`: Groq first, Gemini as fallback, or Mistral with Groq behind it | Free, fast inference; switching provider is one environment variable |
| File storage | Cloudflare R2 (S3-compatible), via `@koora/storage` | Free 10 GB; web and worker share uploaded files |
| Charts | Recharts | |
| Validation | Zod | Every API route that changes data validates its input |
| Monorepo | Turborepo + pnpm workspaces | Shared packages for database, connectors, analytics, AI and storage |
| Local development | Docker Compose (Postgres + Redis) | |

### Repository layout
```
apps/
  web/          Next.js app: pages, API routes, dashboard UI
  worker/       BullMQ worker: imports, connector syncs, anomaly scan
packages/
  ai/           AI provider layer (Groq / Gemini / Mistral)
  analytics/    Metric definitions, query engine, insights
  connectors/   Greenhouse, Google Sheets, Airtable adapters
  db/           Prisma schema, client, seed
  storage/      Local disk or S3/R2 file storage
  types/, ui/   Shared types and components
docs/           Architecture, deployment, roadmap, this overview
```

### Background jobs
| Job | Trigger | What it does |
|---|---|---|
| `parseImport` | File upload | Parses CSV/XLSX and asks the AI for a column mapping |
| `detectColumns` | Connector connected | Reads a connected source's columns and sample rows |
| `processImport` | User confirms the mapping | Creates or updates employee records |
| `connectorSync` | User clicks Sync | Pulls fresh data from Greenhouse, Google Sheets or Airtable |
| `scheduledSyncs` | Every hour | Queues connector syncs that are due |
| `weeklyDigest` | Every hour | Emails each organisation's weekly digest when its day and hour come round |

---

## 4. Infrastructure and costs

Everything runs in Europe (Dublin), the closest option to East Africa.

| Part | Where | Plan | Monthly cost |
|---|---|---|---|
| Web app | Vercel, project `koora` | Hobby | $0 (Pro, $20, needed before charging customers) |
| Worker | Heroku app `koora-worker` | Eco dyno | $5 |
| Database | Heroku Postgres | Essential-0 (1 GB) | $5 |
| Queue | Heroku Key-Value Store | Mini | $3 |
| Files | Cloudflare R2, bucket `koora-imports` | Free tier | $0 |
| Domain | koorahr.me (Namecheap) | | Yearly renewal |
| Auth | Clerk | Free (still on test keys) | $0 |
| AI | Groq, Gemini | Free tiers | $0 |

The $13 of Heroku costs is covered by the GitHub Student Pack credit for 24 months.

### Deploying
- **Web:** pushing to the `production` branch deploys koorahr.me on Vercel: `git push origin staging:production`.
- **Worker:** `git push heroku staging:main` (builds from `heroku.yml`).
- Full setup: [deployment.md](deployment.md).

---

## 5. Data model

| Model | Holds |
|---|---|
| Organisation | A customer company; everything else belongs to one |
| User | A person who signs in; role Owner, Admin or Member (roles not used in the app yet) |
| DataSource | A connected source, its kind, status and credentials (e.g. Google refresh token, API keys) |
| FieldMapping | How a source's columns map to Koora fields |
| ImportRun | One import: status, row counts, errors |
| Employee | Employee record, including manager (reporting line) |
| PipelineRole, Application, Offer | Recruiting data: open roles, candidates, offers |
| DashboardLayout | A saved dashboard and its widgets |

Every query is scoped to the signed-in user's organisation.

---

## 6. Security and privacy

- **Isolation:** every API route checks that the record belongs to the caller's organisation.
- **Input validation:** Zod on every route that changes data.
- **Custom metrics:** whitelisted fields only, no user-written SQL.
- **CSV export:** cells starting with `=`, `+`, `-` or `@` are escaped to block formula injection.
- **Google access:** read-only Sheets scope; OAuth state is signed to prevent forgery.
- **Transport and storage:** HTTPS everywhere; hosting providers encrypt data at rest.
- **Connector credentials** (Google tokens, Greenhouse and Airtable keys) are sealed by the app with AES-256-GCM, bound to the organisation, with key rotation (`CREDENTIALS_KEYS`). See deployment.md.
- **Privacy policy:** published at /privacy.

Known gaps are listed in §9.

---

## 7. Engineering health

| Area | Status |
|---|---|
| Tests | 🟢 Imports, connector syncs, metrics and the AI privacy layer are tested; 98–100% line coverage on those paths, run against a real Postgres |
| CI | 🟢 GitHub Actions runs type check, lint and tests on every push to `staging`, `production` and `main` |
| Error tracking | 🔴 No Sentry; errors are only visible in Vercel and Heroku logs |
| Type checks | 🟡 Web app passes; `packages/connectors` has an existing config error (TS6059 rootDir) |
| Branches | 🟡 Work happens on `staging`; `production` is what's live; `main` is 14+ commits behind |
| Monitoring | 🟡 `/api/health` endpoint exists, but nothing watches it |

---

## 8. Documentation status

| Document | Status |
|---|---|
| [README.md](../README.md) | 🟢 Updated 11 Dec 2026 |
| Koorahr overview (this document) | 🟢 Current |
| [deployment.md](deployment.md) | 🟢 Current |
| [roadmap.md](roadmap.md) | 🟡 Current, but "Go live" (item 1) is done |
| [architecture.md](architecture.md), [getting-started.md](getting-started.md) | 🟡 Accurate but brief; no mention of R2 or the AI layer |
| [packages/ai/README.md](../packages/ai/README.md) | 🟢 Current |
| [CHANGELOG.md](../CHANGELOG.md) | 🔴 Missing everything since the UI refresh (R2, Sheets fixes, source management, privacy policy) |
| Terms of service | 🔴 Doesn't exist |
| API reference | 🔴 Doesn't exist |
| User help / onboarding guide | 🔴 Doesn't exist |

---

## 9. Launch checklist: open items

Needed before inviting customers beyond testers.

| # | Item | Status |
|---|---|---|
| 1 | Verify koorahr.me in Google Search Console (DNS TXT record) | ⏳ Namecheap failed to save the record; retry or ask Namecheap support |
| 2 | Google OAuth app verification (branding, then Sheets scope review with a demo video) | ⏳ Blocked on #1. Option: switch to `drive.file` + Google Picker to skip the scope review |
| 3 | Clerk production instance and keys | ⏳ Still on test keys (warning shows in the browser console) |
| 4 | Rotate API keys and the database password | ⏳ |
| 5 | Email forwarding for privacy@koorahr.me | ⏳ The address is in the privacy policy |
| 6 | Gemini fallback: paid key, or turn it off for Google data | ✅ Off for every prompt with customer data (F1.5); names, emails and IDs are also redacted before any AI call |
| 7 | Terms of service page | ⏳ |
| 8 | Namecheap auto-renew for koorahr.me | ⏳ |
| 9 | Merge `staging` into `main` | ⏳ |
| 10 | Encrypt stored connector credentials | ✅ |
| 11 | Vercel Pro before the first paying customer | Later |

---

## 10. Roadmap: planned, not built

Detail and reasoning are in [roadmap.md](roadmap.md).

### Now: stability
- Sentry error tracking and GitHub Actions CI.

### Next: core product
| Feature | Why |
|---|---|
| BambooHR connector | The most common HR system at the companies we target |
| Scheduled syncs | Sources only refresh when someone clicks Sync |
| Team invites and roles | Roles exist in the database but aren't used; needed to control who sees salary data |
| Export and share | PDF export and shareable dashboard links |
| Large uploads straight to R2 | Removes the 4 MB upload limit |
| File and account deletion | Uploaded files stay in R2 forever today; no self-serve account deletion |
| Edit a mapping after import | Today a wrong mapping means deleting and re-importing |
| Lever and Workday connectors | Workday matters for larger customers |
| Stripe billing | Free trial, then paid plans |

### Later: employee voice and organisation health
- **Surveys:** form builder, templates (pulse, eNPS, exit, onboarding), anonymous mode with a 5-response minimum per group, AI themes and sentiment from open-text answers, survey widgets on dashboards.
- **Organisation health:** one score combining survey results and HR data (attrition, tenure, promotions, manager span), a department heatmap, early warnings, and suggested actions.
