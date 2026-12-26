# Koora PRD: next build phases

Dec 11, 2026 · @Macharia

## Overview

Koora is the affordable people analytics layer over the HR, recruiting and operations tools a company already runs, with an AI agent that answers questions and builds dashboards. This PRD covers the next 6 months of build, in five phases; self-hosting an AI model is the last phase and is not started now.

## Who it is for

| User | Main job in Koora |
|---|---|
| HR lead / HR manager (primary) | Connect sources, keep data clean, build dashboards |
| HR director / CHRO | Trusted headcount, hiring and attrition numbers for leadership |
| Founders and leadership | Quick answers without learning a tool |
| Recruitment agency / RPO | Weekly hiring reports for several clients |

## Goals for this period

1. Ready for paying customers: security launch items closed, errors tracked, CI in place.
2. An agent that builds and improves dashboards from plain-English requests, with autonomy set by each user.
3. Accept any people or adjacent operations data (custom fields, custom datasets) without losing columns.
4. Billing live, with local payment methods.

## Success metrics

| Metric | Target by month 6 |
|---|---|
| Paying organisations | 10 |
| Median time from sign-up to first dashboard | Under 10 minutes |
| Organisations active 4 weeks in a row | 60% of paying orgs |
| Agent suggestions accepted | 50% or more |
| AI column mappings accepted without edits | 80% or more |

Current state is described in the [Koorahr overview](koorahr-overview.md) (11 Dec 2026). Stack stays as is: Next.js 15, Prisma and PostgreSQL, BullMQ and Redis, Clerk, Cloudflare R2, packages/ai with Groq first.

## Build principles

Every feature in this PRD must follow these rules; Claude Code should treat them as hard constraints.

1. **Org isolation.** Every query and route is scoped to the caller's organisation. Add a test for each new route that a user from org A cannot read or change org B's data.
2. **No raw SQL from users or the AI.** All analytics go through the whitelisted `@koora/analytics` query engine. The agent calls tools; it never writes SQL.
3. **The AI sees structure, not people.** Prompts carry schemas, metric definitions and aggregated results. Names, emails and employee IDs are replaced with tokens before any prompt and restored after. Row-level answers need an explicit permission check.
4. **Provider-agnostic AI.** All model calls go through packages/ai, selected by environment variable, so a self-hosted model can be added later with no feature changes.
5. **Validate every write.** Zod on every route that changes data.
6. **Everything reversible.** Dashboard and metric changes are stored as versions with author (user or agent) and can be undone.
7. **Show the source.** Every number in the UI can open its formula, source and last sync time.
8. **Tests and types before merge.** Each feature ships with unit tests and passes CI (type check, lint, tests).
9. **Block sensitive categories.** Health, religion and biometric fields are refused at mapping time with a clear message.

## Phase 1: Stabilise (weeks 1 to 3)

Make Koora safe to put real customer data into. Gate to exit: every item below done.

### F1.1 CI pipeline
- GitHub Actions on every push and pull request: install, type check all packages, lint, run tests.
- Fix the existing TS6059 rootDir error in packages/connectors.
- Done when: a failing test or type error blocks merge into staging and production.

### F1.2 Error tracking and uptime
- Sentry in apps/web (client and server) and apps/worker, with org ID and job name as tags, no personal data in payloads.
- An external uptime check on /api/health with an email alert.
- Done when: a thrown error in a route and in a job both appear in Sentry within a minute.

### F1.3 Encrypt connector credentials
- Encrypt DataSource credentials (Google refresh tokens, Greenhouse and Airtable keys) with AES-256-GCM using a key from the environment; support key rotation with a key version field.
- Migration script encrypts existing rows.
- Done when: the database holds no readable credential, and sync still works for all three connectors.

### F1.4 Production auth and secrets
- Clerk production instance and keys; rotate all API keys and the database password; document the rotation steps in deployment.md.

### F1.5 AI privacy layer
- A `redact()` step in packages/ai that swaps names, emails and IDs for tokens before a prompt and restores them in the reply.
- Gemini free tier disabled for any request that carries customer data.
- Done when: logged prompts in a test run contain no names or emails from the seed data.

### F1.6 Test coverage for the core paths
- Tests for import parsing and mapping, processImport create and update by employee ID, each connector's sync with mocked APIs, and every metric in the registry against fixture data.
- Done when: these paths have at least 70% line coverage.

### F1.7 Activation tracking
- Record sign-up, first source connected, first import completed and first dashboard viewed, per org.
- An internal admin page showing median time to first dashboard and drop-off between steps.

### F1.8 Launch housekeeping
- Terms of service page; privacy@ email forwarding; staging merged into main; changelog updated.

## Phase 2: Dashboard agent and pilots (weeks 3 to 8)

Turn Ask Koora into an agent that builds and improves dashboards, and make the product good enough for paid pilots. Gate to exit: 3 paying pilot organisations.

### F2.1 Agent tool layer
- Tools the model can call, each a thin wrapper over existing validated code: `list_datasets`, `describe_fields`, `list_metrics`, `run_metric` (metric, filters, group by, date range), `create_dashboard`, `add_widget`, `update_widget`, `remove_widget`, `reorder_widgets`, `propose_metric`, `schedule_report`.
- Tool loop in packages/ai with a step limit (default 12) and a token budget per request.
- Done when: "Build a recruitment dashboard for the last 90 days" produces a dashboard of at least 5 relevant widgets with no manual edits.

### F2.2 Change previews and undo
- Agent changes produce a diff against DashboardLayout (widgets added, changed, removed), shown as a preview on the canvas.
- Apply, reject, or apply some; every applied change saved as a version with author agent and the prompt that caused it.
- Done when: any agent change can be undone in one click, including after a page reload.

### F2.3 Autonomy levels
- Per-user setting, with an org-level default and maximum set by admins:

| Level | Behaviour |
|---|---|
| Suggest | Agent answers and lists proposed changes; user applies each one |
| Ask first (default) | Agent prepares the full change as a preview; one click applies it |
| Auto with undo | Agent applies changes directly and shows a log with undo |
| Scheduled | Agent runs saved tasks on a timetable within the user's limits |

- Creating metrics, deleting widgets and anything sent outside Koora always need a preview, at every level below Auto.

### F2.4 Explain and improve
- "Why did X change?" runs breakdowns by department, location and month, names the biggest contributors, and offers to pin the chart.
- "Improve this dashboard" checks for duplicate widgets, wrong chart types, missing prior-period comparisons and empty widgets, then proposes fixes.

### F2.5 Agent-proposed metrics
- The agent can propose a new metric from available fields (formula, description, fields used), validated by the query engine and saved to the registry only after approval.

### F2.6 Weekly digest
- Replace log-only anomaly scan output with an email digest per org: top changes, short explanation, link to the chart. Users choose recipients and day.
- WhatsApp delivery is a later option; keep the digest content channel-neutral.

### F2.7 Scheduled syncs
- Per-source sync schedule (daily or weekly) via BullMQ repeatable jobs, with last-sync status and failure alerts.

### F2.8 Data quality panel
- Per org: missing start dates, duplicate employees, unmapped values, rows that failed import, stale sources. Each with a fix or a link to the affected rows.

### F2.9 Metric source drawer
- Clicking any number shows its formula, source datasets, filters and last sync time.

## Phase 3: Flexible data and connectors (months 3 to 4)

Accept any people or adjacent operations data without dropping columns, and connect the systems local buyers actually use.

### F3.1 Custom fields on core records
- `attributes` JSONB on Employee, Application, PipelineRole and Offer, described by a FieldDefinition table (key, label, type, allowed values, source).
- Unmapped import columns become custom fields instead of being dropped; the AI proposes type and label.
- Custom fields usable as filters, group-bys and metric inputs.
- Done when: importing a file with 5 unknown columns keeps all 5 and they appear in the metric builder.

### F3.2 Custom datasets
- A Dataset (name, columns, time column, grain) for non-person data such as clinic visits, sales or payroll totals, imported through the same pipeline.
- AI suggests dataset name, column types, time column and join keys on import.
- Done when: a user uploads a visits-by-clinic-by-month CSV and charts it in under 5 minutes.

### F3.3 Shared dimensions and joins
- Declare join keys (department, location, month, employee ID, manager) per dataset; value matching with an alias table (e.g. "Kiambu Rd" = "Kiambu Road").
- The query engine supports cross-dataset ratio metrics such as visits per clinician by location.

### F3.4 Metric registry v2
- Metrics defined on any dataset: count, sum, average, distinct count, ratio, rate over period, with a plain-English description.
- The agent reads the registry for answers and writes to it only through F2.5 approval.

### F3.5 Edit a mapping after import
- Change a source's field mapping and re-process existing rows without deleting the source.

### F3.6 Team invites and roles
- Invite by email; Owner, Admin, Member roles enforced on routes.
- A field-level "restricted" flag (e.g. salary) visible only to Owner and Admin, enforced in the query engine and in agent tools.

### F3.7 Local connectors
- SeamlessHR and Workpay connectors (confirm API access first), then JazzHR.
- Each follows the existing adapter interface: connect, detect columns, sync, map.

### F3.8 Large uploads straight to R2
- Signed upload URLs so files go from browser to R2; raises the 4 MB limit to at least 50 MB.

### F3.9 File and account deletion
- Delete uploaded files from R2 after processing (or after a set retention period), and self-serve org deletion that removes all data.

## Phase 4: Monetise and share (months 5 to 6)

Charge customers and let dashboards travel beyond Koora. Gate to exit: 10 paying organisations.

### F4.1 Billing
- Plans by headcount band with a 14-day trial; card payments plus M-Pesa (via a provider such as Paystack or Pesapal; confirm which before building).
- Plan limits enforced: headcount, sources, agent requests per month.
- Move Vercel to Pro before the first charge.

### F4.2 Agency workspaces
- One login manages several client orgs, switches between them, and applies a dashboard template to each.
- Branded weekly client report (agency logo, client name) sent by email.

### F4.3 Export and share
- PDF export of a dashboard; read-only share links with expiry and optional password; restricted fields never shown in shared views.

### F4.4 BambooHR connector
- Subdomain plus API key; employees, departments, locations, job history.

### F4.5 Audit log
- Who viewed, exported, changed or deleted what, including agent actions; viewable by Owner and Admin; retained 12 months.

### F4.6 Lever and Workday connectors
- Build only when a pilot or paying customer needs them.

## Organisations, roles and admin console (O1–O8)

Every new sign-up sets up and describes its own organisation and becomes its Owner. Koora staff work from a separate console at `admin.koorahr.me` and see customer data only under a time-limited grant from the organisation. Full spec: the "Koora feature spec: organisations, roles and admin console" Claude Doc (15 Dec 2026). Built after F4.5, which supplies the audit log that O6 and O8 write to.

### O1 Organisation onboarding wizard
- Replaces the silent org creation on first sign-in; people arriving through an invite skip it.
- Steps (only the first is required): organisation (display and legal name, website, logo, industry, headcount band, countries and locations); contacts (primary, billing); settings (time zone, currency, fiscal year start, date format); context (HR, ATS and payroll systems, which pre-select connectors; what they want to see first, which picks a starting dashboard template); team invites.
- Optional: the website pre-fills name, logo and industry through the AI layer; the user confirms.
- Done when: sign-up to a named org with a template dashboard takes under 3 minutes, and every field can be edited later.

### O2 Organisation settings page
- Tabs: Profile, Contacts, Preferences, Members, Data sources, Billing (placeholder until F4.1), Security (support access, audit log), Danger zone (transfer ownership, delete org).
- Only Owner and Admin edit; Members and Viewers see Profile read-only.

### O3 Roles, invites and ownership
- Adds a Viewer role (view dashboards, no editing) to Owner, Admin and Member from F3.6.
- Transfer ownership: the Owner picks an existing Admin, who must accept; the old Owner becomes Admin. An org always has exactly one Owner.
- Invites can be resent as well as revoked.
- Done when: route tests prove each role can and cannot do exactly what the role table says.

### O4 Platform roles
- `User.platformRole` (NONE, SUPPORT, SUPER_ADMIN), separate from org roles, replaces the `PLATFORM_ADMIN_EMAILS` list. Set only by seed script or by a super admin, never through the customer app.
- Platform roles require two-factor sign-in.

### O5 Admin console at admin.koorahr.me
- Same Next.js app, a separate route group served on the `admin` subdomain, blocked by middleware for anyone without a platform role.
- Sections: Organisations (search, filters, detail with sources, sync health, import errors, AI usage, internal notes), Users, Activation (moves here from `/admin/activation`), System health, Support inbox (O7), Announcements, Feature flags.
- Without a grant the console shows organisation metadata and counts only, never employee rows, dashboards or files.

### O6 Support access grants
- In Settings → Security an Owner or Admin grants Koora support access: scope (View only, or Set up), duration (24 hours, 7 days, 30 days), optional note. The console can email a request; the grant is still approved inside the org.
- Under a grant, "Open organisation" opens the customer app inside that org with a fixed banner naming the end date.
- Every action under a grant goes to the org's audit log; the org can revoke at any time; grants expire on their own. Restricted fields stay hidden unless the scope includes them and the Owner approved it.
- Done when: without a grant, a console request for that org's employees, dashboards or files is refused and logged.

### O7 Support comms
- A Help button opens a thread (subject, message, optional screenshot, current page). Threads land in the console inbox grouped by org, with status, internal notes and saved replies.
- Replies are emailed and shown in the app; customers reply in the app. Replying by email waits on inbound mail (see "Not shipped yet").

### O8 Admin audit
- Every console action (viewing an org, changing a flag, entering an org under a grant, editing anything) is logged with who, what, when and a reason for entering an org.

## Phase 5: Self-hosted AI model (last, not now)

Add Koora's own model only after phases 1 to 4 ship and a trigger below is met; until then, every AI feature runs through packages/ai on hosted APIs with the F1.5 privacy layer.

**Triggers to start this phase (any one)**
- A paying or signed customer requires that their data not reach third-party AI providers.
- Hosted AI spend passes about $250 a month.
- Provider rate limits block core features for paying customers.

### F5.1 Model server
- An open-weight model of the Qwen 3.5 27B class (or the best equivalent at the time) served with vLLM or Ollama on a dedicated GPU server, behind the existing LiteLLM gateway.

### F5.2 Per-tenant routing
- An org-level setting chooses hosted API or Koora's own model; routing happens in packages/ai with no feature code changes.

### F5.3 Quality check before switching
- A fixed evaluation set (column mapping, agent dashboard tasks, explanations) run against both models; switch a tenant only if the self-hosted model scores within an agreed margin.

### F5.4 Bring your own model
- Enterprise customers can point Koora at their own endpoint (Azure, Bedrock or on-premises).

## Data model changes

| Model | Change | Phase |
|---|---|---|
| DataSource | credentials becomes encrypted text plus keyVersion; add syncSchedule, lastSyncAt, lastSyncStatus | 1, 2 |
| ActivationEvent (new) | orgId, event, occurredAt | 1 |
| DashboardVersion (new) | dashboardId, layout JSON, author (user or agent), prompt, createdAt | 2 |
| AgentRun (new) | orgId, userId, prompt, tool calls, tokens, outcome (applied, rejected, partial) | 2 |
| UserSettings (new) | autonomyLevel; org-level default and maximum on Organisation | 2 |
| DigestSubscription (new) | orgId, recipients, day, channel | 2 |
| FieldDefinition (new) | orgId, entity, key, label, type, allowedValues, restricted | 3 |
| Employee, Application, PipelineRole, Offer | add attributes JSONB | 3 |
| Dataset, DatasetRow (new) | dataset schema, time column, join keys; rows as JSONB | 3 |
| DimensionAlias (new) | maps value variants to one canonical value | 3 |
| MetricDefinition | extend CustomCardDefinition to any dataset, add description, createdBy | 3 |
| Membership | enforce Owner, Admin, Member | 3 |
| Subscription (new) | plan, band, status, provider IDs | 4 |
| AuditEvent (new) | actor, action, target, timestamp | 4 |
| Organisation | legalName, website, logoUrl, industry, sizeBand, countries, locations, timezone, currency, fiscalYearStart, dateFormat, systemsUsed, goals, onboardingCompletedAt | O1 |
| OrganisationContact (new) | orgId, type (primary, billing), name, email, phone, address | O1 |
| Role | add VIEWER | O3 |
| User | platformRole (NONE, SUPPORT, SUPER_ADMIN) | O4 |
| SupportAccessGrant (new) | orgId, grantedBy, scope, note, expiresAt, revokedAt | O6 |
| SupportThread, SupportMessage (new) | thread per org with status; messages with author, channel, attachments | O7 |
| AdminNote, Announcement, FeatureFlag, AdminAuditEvent (new) | console notes, banners, per-org flags, console audit | O5, O8 |
| Organisation | aiProvider routing setting | 5 |

## Out of scope

- Self-hosted AI before the Phase 5 triggers are met.
- Payroll, leave management or any feature that makes Koora a system of record.
- Surveys and organisation health score (later roadmap).
- Native mobile apps.
- Storing health, religion or biometric data.
- Users writing SQL or code.

## Build order

One feature ID per session, in this order:

1. F1.1 CI → F1.2 Sentry → F1.3 credential encryption → F1.5 AI privacy layer → F1.6 tests → F1.4, F1.7, F1.8
2. F2.1 agent tools → F2.2 previews and undo → F2.3 autonomy → F2.9 source drawer → F2.4 → F2.5 → F2.7 → F2.6 → F2.8
3. F3.1 → F3.4 → F3.2 → F3.3 → F3.6 → F3.5 → F3.8 → F3.9 → F3.7
4. F4.1 → F4.3 → F4.2 → F4.5 → O3 → O4 → O1 → O2 → O5 → O8 → O6 → O7 → F4.4 → F4.6
5. Phase 5 only when a trigger is met

## Session prompt template

```
Read docs/prd-next-phases.md and docs/koorahr-overview.md.
Follow the Build principles section as hard rules.

Task: implement <feature ID> (<name>).
1. Before writing code, list the files you will add or change and any open questions.
2. <feature steps and acceptance criteria>
3. Run the full pipeline locally and show the output.
4. Update CHANGELOG.md and docs/deployment.md where relevant.
Stop after <feature ID> and summarise what changed and what is left.
```

## Progress

| Feature | Status |
|---|---|
| F1.1 CI pipeline | Done; branch protection deferred (see below) |
| F1.2 Error tracking and uptime | Deferred (see below) |
| F1.3 Encrypt connector credentials | Done; live in production 11 Dec 2026 |
| F1.5 AI privacy layer | Done; live in production 12 Dec 2026 |
| F1.6 Test coverage for the core paths | Done; live in production 12 Dec 2026. 142 tests across the covered paths; line coverage 98–100% |
| F1.4 Production auth and secrets | Done; live on `koorahr.me` 15 Dec 2026: Clerk production instance (`clerk.koorahr.me`) with Google sign-in, users moved by `scripts/move-clerk-users.sh`, webhook signed, Resend sending from `notifications@koorahr.me`. Secret rotation still deferred (see "Not shipped yet") |
| F1.7 Activation tracking | Done; live in production 12 Dec 2026: `ActivationEvent` table with backfill, four steps recorded, `/admin/activation` funnel page |
| F1.8 Launch housekeeping | Live in production 12 Dec 2026. Terms page at `/terms`, linked from the landing page, privacy policy and sign-up; `staging` merged into `main`. privacy@ mailbox is a Namecheap Private Email step (deployment.md) |
| F2.1 Agent tool layer | Done on `staging`: tool loop in `packages/ai`, new `packages/agent` (12 tools, layout diff), `POST /api/agent`. The recruitment prompt is proven with a scripted model; the live-model eval waits on a working Groq key (see below) |
| F2.2 Previews and undo | Done on `staging`: `DashboardVersion` table (migration `20261213090000_dashboard_versions`), proposals previewed on the canvas with New / Changed / Removed badges, apply all, apply selected or reject, change history with undo that works after a reload and keeps later edits |
| F2.3 Autonomy levels | Done on `staging`: per-person level with org default and maximum (migration `20261213120000_autonomy`), auto-apply of safe changes at Auto with undo, Suggest is read-only, scheduled tasks run hourly by the worker with proposals in History; removals, metrics and outbound reports always previewed |
| F2.9 Metric source drawer | Done on `staging`: clicking a KPI card, or **Source** on a custom card, opens a drawer with the formula in plain words, filters, period, datasets with row counts, the data sources behind them with status and last sync, and caveats (e.g. a department filter a metric ignores). `GET /api/analytics/source`, scoped to the caller's organisation |
| F2.4 Explain and improve | Done on `staging`: `explain_change` compares the last 30, 90 or 365 days with the period before, broken down by department and location (source and stage for recruiting) and month, names the top three contributors and returns a widget to pin on request; headcount is explained as joiners minus leavers. `audit_dashboard` finds duplicates, breakdowns better drawn by a built-in chart, periods with no prior-period comparison, and empty or broken widgets, each with the tool calls that fix it; fixes go through the usual preview. Both suggested in the agent panel |
| F2.5 Agent-proposed metrics | Done on `staging`: `OrgMetric` registry (migration `20261213130000_org_metrics`). Approving a `propose_metric` item checks the config again with the query engine and saves it with a unique `org-…` key; undo archives it. The agent sees approved metrics in `list_metrics` and can place them by key. Settings lists them with formula, filters, period and fields used, with archive and restore |
| F2.7 Scheduled syncs | Done on `staging`: each Greenhouse, Google Sheets or Airtable source can sync daily or weekly at a chosen UTC hour (migration `20261213140000_scheduled_syncs`). An hourly BullMQ repeatable job (`scheduled-syncs`) claims due sources by moving `nextSyncAt` on, then queues `connector-sync` with retries, so missed runs catch up and nothing runs twice. Each source records its last attempt, last error and failures in a row; owners and admins get one email when a source starts failing (Resend, see "Not shipped yet"). The data sources page has the schedule controls and shows the failure |
| F2.6 Weekly digest | Done on `staging`: `DigestSettings` per organisation (migration `20261213150000_weekly_digest`): on or off, day, UTC hour and recipients, who must be Koora users of the organisation (checked on save, on approval and again at send time). Set in Settings → Weekly digest, or by approving the agent's `schedule_report`, which undo reverts unless someone has edited the settings since. `buildDigest` returns channel-neutral content: headcount against a week ago and the five biggest moves among presets, approved metrics and dashboard custom cards, each with a one-line explanation (plus the top contributors from `explain_change` for 30, 90 and 365-day windows) and a link to its dashboard. An hourly `weekly-digest` job claims due organisations the same way scheduled syncs do and emails them through the F2.7 email helper; the log-only `anomaly-scan` job is removed. No names appear in a digest. |
| F2.8 Data quality panel | Done on `staging`: a **Data Quality** page (`/data-quality`, `GET /api/data-quality`) built on `getDataQuality` in `@koora/analytics`. It lists, per organisation: people with no start date (fixed in place, with undo, through `PATCH /api/data-quality/employees/[id]`); possible duplicate people (same email, or same name when neither has one), linked to their sources; unmapped values (columns nobody mapped, and employment types the import could not read), linked to the mapping; rows that failed in each source's latest import, linked to that import's error log; and stale sources (failing, never synced, or past 2, 8 or 30 days without a sync for daily, weekly or manual), linked to the data sources page. No new tables. It shows names to the organisation's own users and is never given to the AI. |
| F3.1 Custom fields | Done on `staging`: an `attributes` JSONB column on Employee, PipelineRole, Application and Offer, described by a `FieldDefinition` table (key, label, type, allowed values, source; migration `20261213160000_custom_fields`). An import or sheet column with no confident core match becomes a custom field (`custom:<key>` mapping) with a label and type the AI proposes from column names and redacted samples; columns that look like health, religion or biometric data are blocked by name and never sent to the AI. The mapping screens offer "Keep as custom field" with an editable name and type, and the server refuses sensitive or clashing choices (and now only touches mappings of the import's own source). Custom fields appear in the card builder (`GET /api/metric-fields`), Ask Koora's suggest mode and the agent's `describe_fields`, as filters, group-bys and sum/average/min/max inputs. Metrics that use one run in memory over at most 50,000 rows, because Prisma cannot group on JSON. |
| F3.4 Metric registry v2 | Done on `staging`: two new aggregations in the query engine, with no migration. **Distinct count** counts the different values of any groupable field, including custom text and category fields, with empty values left out. **Ratio** divides one metric by another, on the same dataset or across two: a top (`field`, `filters`, `measure`) and a `denominator` (field, aggregation, filters, optional date field), optionally × 100 (`percent`). Each part runs as an ordinary org-scoped metric. A zero divisor shows —, a breakdown is allowed when both parts are on one dataset, and previous-period comparisons work. A rate over a period is a ratio whose top is windowed and whose divisor is not: the new presets are **Attrition Rate (Last 12 Months)** and **Applications per Open Role**. Every metric's plain-English formula (`describeMetricConfig`) covers both and names both datasets as sources. The agent's `list_metrics` now returns a formula for every preset and approved metric, `propose_metric` lists the fields both parts read, `explain_change` skips breakdowns for cross-dataset ratios, and the agent still writes to the registry only through F2.5 approval. The card builder has a Ratio option with a "Divided by" section, and Ask Koora's suggest mode can return both new aggregations. |
| F3.2 Custom datasets | Done on `staging`: a `Dataset` (key `ds_<name>`, name, description, time column, grain) and `DatasetRow` (JSONB attributes, tagged with the source and import run) for data that is not about people (migration `20261213170000_custom_datasets`). When an upload has no confident name, email or employee ID column, the mapping screen suggests "A dataset" instead of "People records" (either can be chosen): rules pick column types, the time column (period spellings such as `2026-03`, `2026-Q2`, `Jan 2026` and xlsx date serials) and the grain, and the AI refines the name, labels and time column from column names and three redacted samples per column, never seeing health, religion or biometric columns. The user can rename the dataset and columns, change types, leave columns out, or add the rows to an existing dataset. `POST /api/imports/[id]/dataset` checks every choice (org-scoped, sensitive columns refused) and the worker adds the rows in one transaction, up to 50,000 per file. Columns become fields in the metric registry (`ds_<name>.count`, `ds_<name>.attr.<column>`), so datasets work in the card builder, Ask Koora and the agent's `describe_fields`; grouping by the time column buckets by the grain, sorts by period and draws a bar chart over time. The source panel names the dataset and the uploads its rows came from, and deleting a source with purge removes its rows. |
| F3.3 Shared dimensions and joins | Done on `staging`: five shared dimensions (department, location, month, employee ID, manager) with `DimensionLink` (one field per dataset and dimension) and `DimensionAlias` ("Kiambu Rd" means "Kiambu Road") tables, both org-scoped (migration `20261213180000_shared_dimensions`). Employee and role department and employee location are linked built in. The dataset import suggests a dimension per column from its name and type (the time column is the month) and the user can change it; Settings → Shared dimensions links any custom or dataset field, adds and removes aliases, and offers undo. A metric config can set `dimension` instead of `groupBy`: each dataset groups by its own linked field, values match ignoring case, accents and punctuation and then through the aliases, and a ratio across two datasets joins its parts on the matched value, e.g. visits per clinician by location. The card builder lists shared dimensions under "Group by", the source panel names the field each dataset joined on, and Ask Koora and the agent's `describe_fields` see which fields carry a dimension (names only, never values). |
| F3.6 Team invites and roles | Done on `staging`: an `Invite` table (email, role, inviter, 14-day expiry, accepted or revoked) and `User.removedFromOrganisationId` (migration `20261213190000_team_invites`). Owners and Admins invite by email from Settings → Team; the invite is emailed through Resend when `RESEND_API_KEY` and `EMAIL_FROM` are set on Vercel, and otherwise the screen shows the sign-up link to send by hand. A person joins at first sign-in when one of their verified Clerk email addresses has a waiting invite (no token in the link). Admins can do everything but grant, change or remove the Owner role, and an organisation always keeps one Owner. Role changes, removals and revoked invites each have undo; a removed person is put back only if they have not joined elsewhere. Members keep dashboards, Ask Koora, insights and the agent, but `requireManager` returns 403 on every change to connectors, imports, data source schedules, field mappings, exports, data quality, shared dimensions, the metric registry and the digest, and they cannot approve or undo agent metrics or scheduled reports. Restricted fields: `offer.baseSalary` is restricted built in, and Owners and Admins can restrict any custom field or dataset column in Settings → Team. `executeMetric` and the source drawer refuse a restricted field unless the caller's role grants it (the default is refusal), the card builder and `GET /api/metric-fields` hide them from Members, and the agent, the digest and worker insights never see them: `describe_fields` and `list_metrics` leave them out, `run_metric` refuses them, and approved metrics that use one are skipped. |
| F3.5 Edit a mapping after import | Done on `staging`: the data sources page has "Edit mapping" on every upload, Google Sheet and Airtable source whose columns were mapped by hand. Saving reads the source again with the new mapping: a sheet or base syncs, and an upload's file is read again from R2 through a new import run (`metadata.remap`); a running import, an upload with no stored file, or a file imported as a dataset is refused with 409. Rows now match the people the source already holds by record ID, then email (any case), then full name, each person at most once per run (`EmployeeMatcher` in `@koora/db`), and update them in place, so ids and manager links stay. This also fixes Google Sheets sources without an ID column adding everyone again on every sync (Airtable falls back to its record IDs, so it never did). A column no longer mapped clears the field it filled. The response carries the mapping it replaced, and the page's Undo posts it back, which reads the source again with it. No migration. |
| F3.8 Large uploads straight to R2 | Done on `staging`: the upload form asks `POST /api/imports/upload-url` for a signed PUT URL (15 minutes, bound to the file's size and type, key under `uploads/<organisationId>/`), sends the file straight to R2 with progress, then `POST /api/imports/upload/complete` checks the key belongs to the caller's organisation, reads the stored size, and starts the import (idempotent per key). CSV files can be up to 50 MB; Excel files up to 10 MB, because the worker reads a whole workbook into memory and a 15 MB workbook peaked near 575 MB against the Eco dyno's 512 MB (a 50 MB CSV peaked near 520 MB). Without a bucket (`STORAGE_DRIVER=local`) the form falls back to the old 4 MB route. Needs the R2 CORS policy in deployment.md (R2 setup, step 4) before it works in production. No migration. |
| F3.9 File and account deletion | Done on `staging`: a daily worker job (`file-retention`, 03:20 UTC) deletes an uploaded file once no import has read it for 30 days, and marks its import runs `metadata.fileDeletedAt`; editing a mapping starts a new run on the file, which keeps it another 30 days. The same job deletes direct uploads under `uploads/` that no import points to after 24 hours. The data sources page shows "File expired" instead of "Edit mapping" for such an upload, and remapping or confirming it is refused with 409. Deleting a data source now deletes its files first (502, and the source kept, if one cannot be deleted). Settings has "Delete organisation" for the Owner only: typing the organisation's name confirms it, a running import blocks it (409), then `DELETE /api/organisation` deletes every file, every row in one transaction (`deleteOrganisationRecords` in `@koora/db`) and the members' Koora accounts, and signs the Owner out. Signing in again starts a new, empty organisation. Tests cover the other organisation staying untouched. Privacy policy section 8 updated. No migration. |
| F3.7 Local connectors | Not built: API access could not be confirmed for any of the three (checked 2026-12-13). See the three F3.7 rows under "Not shipped yet". |
| F4.1 Billing | Deferred (13 Dec 2026): the payment provider for cards and M-Pesa is not chosen yet. When built, plans use placeholder headcount bands and prices kept in one editable config file. |
| F4.3 Export and share | Done on `staging`: **Export PDF** on the dashboard opens a print page (`/dashboard/print`) with the organisation, dashboard name, filters and export date, and the browser saves it as an A4 landscape PDF. Owners and Admins can create read-only share links (**Share**): expiry of 1, 7, 30 or 90 days and an optional password (scrypt). Only a hash of the token is stored and the link is shown once. Links can be turned off and back on; ten wrong passwords lock a link until it is turned back on. `/share/<token>` needs no sign-in and shows the saved layout live, with rolling periods moving with the calendar. Each widget's query is built on the server from the stored layout, always with Member access, so restricted fields are never shown, and the recent hires table (names) is hidden. The source drawer and "Explain this" are not shown in shared or printed views. Views are counted per link. Migration `20261213200000_share_links`. |
| F4.2 Agency workspaces | Done on `staging`: a `Membership` table (migration `20261214090000_memberships`, backfilled from every user's current organisation and role) lets one login belong to several organisations with a role in each. `User.organisationId` and `User.role` mirror the organisation being worked in, so every org-scoped query is unchanged; the organisation menu in the header switches (only to an organisation the person belongs to), lists pending invites to join, and starts a new organisation. An Owner or Admin who starts one can make it a client of theirs (`managedByOrganisationId`), which gives the agency no data access by itself. **Copy to…** on a dashboard copies it to client organisations where the caller is an Owner or Admin, as their default dashboard, with undo, and warns about cards that read the source's own custom fields. Settings has a report logo (https URL) and lists clients; a client's weekly digest says "Prepared by" the agency, with its logo. Team lists, digests, sync alerts, scheduled tasks and the AI's people redaction now go by membership; deleting an organisation keeps members who belong to another and moves them there. |
| F4.5 Audit log | Done on `staging`: an `AuditEvent` table (migration `20261215090000_audit_log`) records who did what to which target, with the person's name kept if they later leave. Logged: dashboard create, change (once per 10 minutes while editing), rename, delete, copy and PDF export; share links created, turned off or on, and opened (once an hour per link, as "Someone with the link"); agent changes applied, rejected, undone and auto-applied (shown as "Koora agent for <name>"), and scheduled tasks; data sources connected, changed, synced, scheduled, remapped, downloaded and removed; uploads and imports; start-date fixes (by record id only); shared dimensions; metrics; invites, role changes, removals and restores, field access; autonomy limits, digest and logo; new organisations. Details hold names and counts, never employee or candidate records. Owners and Admins see it under Settings → Audit log, filtered by kind and date, 50 at a time (`GET /api/audit`, Members get 403). The worker's daily `audit-retention` job (03:40 UTC) deletes entries older than 12 months. Tests: recording, dedupe, organisation isolation, paging, a removed member's name, retention, and the route's Member refusal and filters |
| F4.4 BambooHR connector | Done on `staging`, not yet tried against a live BambooHR account (see "Not shipped yet"). An Owner or Admin connects with the subdomain (a pasted `acme.bamboohr.com` address works) and an API key, sealed like the other connector keys. A sync asks BambooHR's custom report (`POST reports/custom?format=JSON`) for a fixed list of fields only: ID, names, work email, department, division, job title, location, hire and leaving dates, status, employment type and manager. Pay, identity numbers, date of birth, gender, ethnicity, marital status, personal contact details and health are never requested, and any extra field in the reply is dropped. People are matched by BambooHR ID, then email, then name, so a re-sync updates rather than duplicates; managers are linked once everyone is saved. Job history comes from `employees/changed/tables/jobInfo?since=` (everything on the first sync, changes since the last one after that) and is kept per person as dated job title, department, division and location. BambooHR sources sync on demand, on a schedule, and by Koora Support under a Set up grant. Tests: the field list against the blocked and sensitive lists, Basic auth with the key and "x", subdomain checks, sync with managers, job history and extra fields dropped, re-sync, a failed job history call, the connect route and the role matrix |
| F4.6 Lever and Workday connectors | Not built, on purpose: the PRD says to build them only when a pilot or paying customer needs them, and none has asked yet. |
| O3 Roles, invites and ownership | Done on `staging`: a Viewer role (migration `20261216090000_viewer_role_owner_transfer`) sees every dashboard in the organisation and can explain a card, but cannot build or change dashboards, run Ask Koora or the agent, or copy dashboards; the dashboard page hides those controls and the routes return 403. The Owner role is never granted by invite or role change: the Owner offers it to an Admin under Settings → Team, the Admin accepts or declines within 7 days, and on accept the old Owner becomes an Admin (one transaction, which re-checks both roles). The Owner can withdraw the offer; demoting or removing the Admin drops it. The migration turns pending Owner invites into Admin invites. Invites last 7 days and can be resent (fresh 7 days, emailed again) as well as revoked. Scheduled agent tasks owned by someone now a Viewer are skipped. Everything is in the audit log. Tests: team rules in the database (Viewer, resend, transfer accept, decline, withdraw, lapse, drop), the routes, and a role matrix that calls 29 routes as each of Owner, Admin, Member and Viewer and checks exactly who gets 403 |
| O4 Platform roles | Done on `staging`: `User.platformRole` (NONE, SUPPORT, SUPER_ADMIN; migration `20261216100000_platform_roles`), separate from organisation roles. Set only by `packages/db/prisma/setPlatformRole.ts` or by a super admin (`setPlatformRole` refuses everyone else and refuses changing your own role). The first super admin is bootstrapped once from `PLATFORM_ADMIN_EMAILS` (a verified Clerk email on the list, and only while no super admin exists); after that the list does nothing. Staff pages and routes check the role and the second step on every request: no role gets a 404, no second step gets a 403 or the page to set it up or enter a code. The second step is Koora's own authenticator check (`packages/agent/src/staffTwoFactor.ts`, migration `20261219100000_staff_two_factor`), because Clerk's needs a paid plan: TOTP codes that work once, ten hashed single-use backup codes, a sealed secret, a lockout after five wrong codes, and a 12-hour console session tied to the Clerk session. The activation page uses this check. Staff own test organisations stay normal organisations. Tests: the access decision, bootstrap (once, verified email only), who may set roles, the RFC 6238 values, code and backup code reuse, lockout under parallel requests, and that only the two authenticator routes open before the second step |
| O1 Sign-up wizard | Done on `staging`: someone who signs up without an invite is sent to `/onboarding` instead of getting an organisation made for them. Five steps, only the organisation name required: organisation (name, legal name, website, logo, industry, size band, countries, main locations), contact (primary, and billing if different), settings (time zone, currency, fiscal year start, date format), context (HR, ATS and payroll systems; what they want to see first) and team invites. "Fill in from website" reads the public home page (https only, public addresses only, every redirect checked, 5 s, 512 KB) for the name and logo, and asks the AI layer to pick an industry from a fixed list. Nothing is saved until the last step; then one transaction creates the organisation, contacts, the Owner membership and a first dashboard picked from their goals (Hiring only → Recruitment Funnel, attrition or headcount → Workforce Analytics, otherwise Executive Overview), and the invites go out. They land on Data sources with the connectors that match their systems marked Suggested. People who arrive by invite skip it. Migration `20261216110000_organisation_profile` adds the fields and `OrganisationContact`, and marks existing organisations onboarded. Tests: the schemas, template choice, connector suggestions, creation in one go (and refused a second time), the route, and the prefill's address checks |
| O2 Organisation settings | Done on `staging`: Settings is now in tabs, kept in the address (`?tab=`): Profile, Contacts, Preferences (dates, money, systems and goals), Members, Data sources (link to connectors, approved metrics, custom dimensions), Agent (autonomy, digest, scheduled tasks), Billing (placeholder), Security (support access since O6, and the audit log) and Danger zone (delete; ownership transfer stays in Members). `GET/PATCH /api/organisation/profile` saves one section at a time with Zod, Owners and Admins only; each save can be undone, and the audit log records which fields changed, never contact details. Members and Viewers see Profile, Members and Agent, with the profile read-only and contacts hidden. The logo is edited in Profile; agency branding shows there only for agencies and their clients. Tests: the route (contacts hidden, 422, 403, audit by field name) and the role matrix |
| O5 Admin console | Done on `staging` (migration `20261216120000_admin_console`): the console at `/admin`, or at the root of `ADMIN_HOST` (for example `admin.koorahr.me`) when that is set, where `/admin` on the app then answers 404. Staff need a platform role and two-step verification (O4). Organisations: search by name, website or ID, filters by sector, size, country, sign-up dates, activation stage and last activity (the latest action a person took in the audit log). The detail page shows profile, contacts, members and waiting invites (with resend), activation, sources with sync health, failed imports (counts only), record counts, agent use in 30 days, feature flags and internal notes. Users: email search across people and waiting invites, their organisations, resend, and sign out everywhere (super admins only). Activation shows the organisations stuck at each step. System health: the import queue and failed jobs, sync failure rate by connector, imports and agent proposals in 7 days, database size. Announcements: a banner for every organisation or one, with start and end, ended early with undo. Feature flags (`agent`, `share_links`) are checked by the agent and share-link routes. Without a support grant the console shows metadata and counts only: no employees, candidates, dashboards, files or import rows. Tests: console routes (404 without a role, 403 without two-step verification, 422, super-admin sign-out, invite link on the app host), flag enforcement, host routing, and the admin queries against Postgres |
| O8 Console audit trail | Done on `staging` (migration `20261216130000_admin_audit`): `AdminAuditEvent` records every console action with the staff member's name, the action, the organisation (its name is copied, so entries outlive a deleted organisation), the target, small details (old and new value) and the time. Opening an organisation asks for a reason first (support request, error or failed sync, set-up, account question, or something else in the staff member's words), logged as `org.open`; reloading with the same reason within 30 minutes counts once. Notes, flags, invite resends, sign-outs, announcements and people searches are logged too, and a write that cannot be logged fails rather than going unrecorded. The console log page filters by staff member, action and organisation; each organisation page shows its latest staff activity. Tests: the routes log each action and log nothing when refused, reasons are required, repeat opens are merged, and entries survive the organisation |
| O6 Support access grants | Done on `staging` (migration `20261216140000_support_access`): under Settings → Security an Owner or Admin gives Koora Support access for 24 hours, 7 days or 30 days, as View only or Set up, with an optional note; only the Owner can include restricted fields. One grant is live at a time (a new one replaces it), it ends on its own, and an Owner or Admin can end it at once, with undo while its time is still ahead. Every page of the app shows "Koora Support is viewing this organisation. Access ends on [date]." while a grant is live. From the console, staff ask for access (scope and reason); the Owner and Admins get an email linking to Settings → Security, where the request waits. Under a grant the console opens employees (200 rows, restricted fields hidden unless allowed, the source's raw record never), dashboards (names and cards) and imported files (names, counts, status); under Set up it can also start a sync. Every look, sync, request and refusal goes in the console log and in the organisation's own audit log as "Koora Support (name)". Without a grant, asking for employees, dashboards or files is refused and logged. Tests: the done-when refusal in both logs, Owner-only restricted fields, hidden fields, replace, revoke, restore, expiry, another organisation's grant opening nothing, sync needing Set up, the console routes, and the role matrix |
| O7 Support comms | Done on `staging` (migration `20261216150000_support_threads`): a Help button in the top bar opens a form with subject, message, an optional screenshot (PNG, JPEG or WebP up to 2 MB, checked by its bytes) and the current page. Everyone in the organisation can ask; Owners and Admins see every thread under Help, others their own. Each new thread or customer reply is emailed to `SUPPORT_INBOX_EMAIL` when set. The console's Support inbox groups threads by organisation with status Open, Waiting on customer or Closed; a thread shows every message, internal notes (never shown to the organisation), the page it was asked from, the asker's email and the organisation's support grant, or a one-click access request. Staff replies are emailed to the asker and shown in the app, and move the thread to Waiting; a customer reply reopens it. Saved replies can be inserted into any reply. Every reply, note, status change, screenshot view and saved-reply change goes in the console log. Tests: members see only their own threads, another organisation gets 404, notes hidden from the organisation, reopen on reply, screenshot checks, reply emails and notes not emailed, and the console routes |
| D0.1, D0.2 Dashboard filters | Done on `staging`: filters reach every card, custom cards included, with badges on the cards that do not simply follow them |
| D2.1 Visual spec (first part) | Built for custom cards: one validated spec (`packages/agent/src/visual.ts`) holds chart type, order, limit, colour, total and values. The card builder and Ask Koora edit it; the dashboard, shared links and PDFs read it. Invalid settings are refused on save. Built-in charts and drag-and-drop fields are not covered yet |
| Interactive dashboard (direction step 3) | Built: clicking a part of a chart filters the dashboard (`components/analytics/chartSelection.tsx`, `lib/widgets/parts.ts`); filters on any allowed field (`packages/analytics/src/filters.ts`, `GET /api/filters` for values) reach every card, shared links, PDFs and card insights; area, donut and share-of-100% charts, switchable on the card. Sensitive fields are refused, restricted ones need an Owner or Admin. The headcount and attrition presets now match the built-in cards |
| Reports tab | Built: `/reports` lists the monthly workforce report and the quarterly board pack, `/reports/<key>?period=2026-11` builds one on demand (`packages/analytics/src/reports.ts`) with formulas and notes, and Export PDF prints it and logs `report.export_pdf` |
| D4 Scheduled reports | Built (migration `20261219200000_scheduled_reports`): `ReportSchedule` per organisation and report, `ReportRun` with frozen figures, Draft → Approved → Sent, edits guarded by a revision number. Commentary from rules, reworded by AI only when every number checks out (`packages/agent/src/reportCommentary.ts`). PDF drawn with pdf-lib (`reportPdf.ts`). Hourly `report-schedules` and `report-send` jobs. Review at `/reports/runs/<id>`, archive on `/reports` |
| D2.1, D2.2 Field panel, second breakdown, pivot (direction step 5) | Built and deployed (19 Dec 2026): `splitBy` and `dateLevel` in the metric spec (`packages/analytics/src/metrics.ts`), with subtotals measured over their own records, so averages and distinct counts are right, not sums of cells. Restricted fields are refused as a second breakdown too. One set of chart rules (`chartUnavailable`, `recommendedChart` in `packages/agent/src/visual.ts`) for the dashboard, the builder and Ask Koora. `SplitChart.tsx` draws stacked, 100%, grouped, stacked area, multi-line and pivot; `FieldPanel.tsx` and `lib/widgets/fieldZones.ts` are the drag-or-click panel. The five chart colours changed (violet and pink) so any two stay apart for colour-blind readers. No migration. Left for later: the saved visuals library, and related-dataset fields (step 6) |
| D1.5 Calculated fields (direction step 6) | Built and deployed (19 Dec 2026): Owners and Admins write a formula, or describe it and Koora drafts it, and test it on sample records before saving (Settings, or the card builder). Formulas cover arithmetic, if/then, dates, text and buckets. Koora's own parser (`packages/analytics/src/expressions.ts`) checks and runs them; nothing reaches the database as SQL. Table `CalculatedField`, migration `20261220090000_calculated_fields`; changes are audited and removal can be undone |
| D1.4 Links between datasets (direction step 6) | Built and deployed (19 Dec 2026): Owners and Admins match a field in one dataset with a field in another, seeing the match rate before saving. Many-to-one only: links whose values repeat on both sides are refused with the reason. Suggestions come from names and values in common, worked out in code so no values go to the AI provider. Settings shows a diagram; the card builder lists linked fields under their dataset. Table `DatasetLink`, migration `20261220100000_dataset_links`; changes are audited and removal can be undone |
| D2.6 Targets (direction, after step 6) | Built and deployed (19 Dec 2026): a target value and which way is good, kept on the widget (`packages/agent/src/target.ts`), for the number cards and custom cards. Drawn as a dashed line where the scale allows, with a status badge that always has an icon and words. With a breakdown the target is for each group, so a total is not judged against it. The builder, the card settings and Ask Koora set it. No migration |
| D3.2 Explain from any point (direction step 7, first part) | Built and deployed (19 Dec 2026): `explainPoint` (`packages/agent/src/explainPoint.ts`) compares a bar or point of a custom card with the period before and breaks both down by up to 10 category fields, never restricted fields or people. The AI gets only those totals, through the privacy layer, and is told not to guess causes. The panel (`ExplainDrawer.tsx`) shows the numbers beside its summary and links to the source. Opened by right-click, by a click on a period, or from **Explain this**. No migration |
| D3.3 Insights on the chart (direction step 7, second part) | Built and deployed (19 Dec 2026): `chartMarks` and `forecastOf` (`packages/agent/src/chartInsights.ts`) work from the card's own result, with no AI call and nothing new sent to the provider. Marks need 8 complete periods, at most 3 unusual values are marked, and a difference has to be larger than chance would give. The server lists the periods that are not complete (`incompletePeriods` in `packages/analytics/src/metrics.ts`) so they are never judged or forecast from. The forecast is a damped recent trend with a band meant to hold about 8 times in 10; on simulated series it held 75 to 92% of the time. Kept on the widget as `insights` and `forecast`; Ask Koora can set both. No migration |
| D3.1 Ask to build or change a visual (direction step 7, third part) | Built and deployed (19 Dec 2026): the agent edits part of a card's metric (`applyMetricChanges`, `packages/agent/src/metricChanges.ts`) and refuses a change that would do nothing. `find_values` lists the values of a category field with counts, so filters match the real spelling; restricted fields, people and near-unique fields are refused. Each edit returns what the card now shows, with a warning when no records match. A follow-up sends the open proposal's id and the selected items; `/api/agent` loads them from the stored version, in the caller's organisation only, and closes the old proposal once the new one is saved. One proposed custom card opens in the settings panel with a live preview (`CustomCardBuilder` `side`). The preview lists what each card measures and what changed (`lib/widgets/cardSummary.ts`). Autonomy levels apply as before. No migration |
| D3.4 AI help with data (direction step 7, last part) | Built and deployed (20 Dec 2026). **On import** of a custom dataset, fixed rules (`packages/db/src/cleanup.ts`) check the whole file and propose clean-up: "N/A" as empty, "KES 1,200" as a number, one spelling per category, Total rows and repeated rows left out. The person chooses on the mapping page, the import reports what each rule did, and the file is never changed. Links to existing datasets are suggested from values in common (`suggestFileLinks`) and made after the import. Names, labels and types still come from the AI with redacted samples; clean-up and links use no AI. **What else should I track?** (`packages/agent/src/suggestMetrics.ts`) gives Ask Koora metrics the organisation's fields can answer and the dashboard does not show, each run first so it has data. **Ask about your data** on the Data quality page (Owners and Admins): the AI turns the question into a checked query from field names alone, and Koora finds the records (`packages/analytics/src/records.ts`); they never go to the AI. Restricted fields are left out everywhere. No migration |
| Several Google Sheets and tabs (F3.2, first part of D1.3) | Deployed (20 Dec 2026): up to 10 spreadsheets connect with one Google sign-in, and `/api/data-sources/[id]/tabs` lists the tabs of one and makes a data source per chosen tab, kept by tab ID (`sheetId`) so a rename or reorder changes nothing. Sources connected before this keep reading the first tab. A tab of people maps as before. A tab of other data goes through the dataset import (`metadata.sheet` in place of a file), and `connector-sync` then replaces that source's rows in one transaction, keeping the old ones when the sheet is empty or a chosen column is gone. Tests use stand-ins for Google. No migration |
| Several Airtable tables (F3.2, part of D1.3) | Deployed (20 Dec 2026): one token connects a base, and `/api/data-sources/[id]/tabs` lists its tables and makes a data source per chosen table, of people or other data, as for Google Sheets. Linked records are read as names, empty columns are kept, and reads wait out Airtable's rate limit. Sources connected before this keep their table. A sync that reads nothing because of an error now fails and retries instead of counting as done, for every connector. Tests use stand-ins for Airtable. No migration |
| Start a failed import again (F3.2) | Deployed (20 Dec 2026): every import page links back to all imports, and a failed upload, tab or table has **Start again**, which clears its mapping and reads its columns again through `/api/imports/[id]/restart`. Refused when the file was deleted, for plain syncs, and for a source that has imported before, whose mapping works. A dataset made by the failed try is offered again. No migration |
| Any REST API as a source (D1.3) | Deployed (21 Dec 2026): an Owner or Admin connects any https API that answers with JSON, with no sign-in, an API key in a header or the address, a bearer token, or a user name and password; a dot path to the list of rows (Koora suggests the lists it finds when the path is wrong); and paging by page number, offset and limit, a cursor in the answer, or a next link in the answer or the Link header. Koora reads the first page to check the settings, then the rows go to the import page as a dataset or people, and scheduled syncs read every page again, with the existing refresh log, column-change checks and retry. Nested fields become columns such as `address.city`. Requests go only to public https addresses: the address is checked as the connection is made, redirects are not followed, next links must stay on the same site, and an answer is capped at 20 MB, 500 pages and 50,000 rows. Settings are stored encrypted; the audit log records the site and sign-in type, never the key (migration `20261221090000_rest_api_source`). |
| Push API as a source (D1.3) | Done on `staging`, not deployed: an Owner or Admin sets up a push API with a name and gets an address and a key, shown once (only its sha256 hash and last four characters are kept; **New key** replaces it at once). Systems send `POST /api/public/push/<id>` with `Authorization: Bearer <key>` and a JSON list of rows, on its own or under `rows`; nested fields become columns. Each push replaces the last. The first push goes to the import page as a dataset or people; later pushes run the same sync as **Sync now**, with the refresh log, column-change checks and retry. A wrong key and a missing source answer alike; pushes are capped at 4 MB and 50,000 rows and must be 10 seconds apart. The latest push is kept as a file and deleted with the source or organisation (migration `20261222090000_push_api_source`). |

## Not shipped yet: come back to these

Items skipped or left unfinished, so nothing gets lost. Remove a row when it ships.

| Item | From | Why it was left | What finishing it takes |
|---|---|---|---|
| Live check of data questions and metric suggestions | D3.4 | Tested with a scripted AI only, so how well the real model words queries is not known | Ask the example questions signed in, on real data, then add the misses to `agent.eval.test.ts` |
| Clean-up and link suggestions for people files | D3.4 | Only custom datasets have them; a people file keeps its own column mapping and checks | Run the same rules in `processImport` and show them on the people mapping page |
| Fixing records from the answer to a data question | D3.4 | The answer lists the records (100 at most); fixing is done in the source | Links to each record, and a CSV of the full list |
| Live check of building and changing cards in words | D3.1 | Tested with a scripted AI only, so how well the real model picks fields and values is not known | Try the example requests signed in, on real data, then add the misses to `agent.eval.test.ts` |
| Change a built-in widget's metric in words | D3.1 | Built-in widgets have a fixed metric; Koora adds a custom card instead | Describe built-in widgets as metric specs, then edit them like custom cards |
| Marks and forecasts on built-in charts | D3.3 | Built-in charts such as the headcount trend do not use the metric spec, so nothing says which of their periods are complete | Return the same `periods` from their queries and pass them to `chartMarks` and `forecastOf` |
| Marks on separate lines, side-by-side bars and groups | D3.3 | Only a single series or a stacked total is judged; a county that stands out from the others is not marked | Run the marks for each series, with a limit per chart, and add a rule for outliers among groups |
| Seasons in forecasts | D3.3 | The forecast follows the recent trend only, and the card says so | A seasonal term once a card has at least two full years |
| Live check of marks and forecasts | D3.3 | Tested with simulated and recorded data only | Open period cards signed in, on real data, and judge whether the marks are useful |
| Parameters for what-if figures | D2.6 | Only targets were built; a user-set value such as "planned headcount" cannot be used in a calculation yet | Named values per organisation that calculated fields can read, with a control on the dashboard |
| Explain a point on built-in charts | D3.2 | Built-in charts use their own queries, not the metric spec that the comparison needs | Describe those charts as metric specs, then pass them to `explainPoint` |
| Explain one colour of a stacked bar | D3.2 | The whole bar is explained, with its colours as the first list | Accept a second label in `explainPoint` and the menu |
| Live check of point explanations and targets in Ask Koora | D3.2, D2.6 | Tested with recorded data and a scripted AI only | Try both signed in, on real data, and read the AI's wording against the numbers |
| Scheduled reports: the rest of D4 | D4 | Left out of the first version | Weekly hiring report, comparison with the same period last year, financial-year quarters, two snapshots side by side, custom reports, and letters outside Western European alphabets in the PDF (they print as "?") |
| Dashboard views before tracking | F1.7 | Views were never logged, so the backfill can't recover them; older organisations only count from their next dashboard visit | Nothing to build; the funnel fills in as people return |
| Staff check in middleware | O4 | Middleware runs before the database is reachable, so the platform role is checked in each console page and route instead | Fine as is; revisit if the console moves to its own app |
| Pinned address for the website prefill | O1 | The prefill checks the host's addresses before fetching, but the fetch looks the name up again, so a host that changes its DNS answer in between could still reach a private address | Fetch through a dispatcher that connects to the address already checked |
| Cost dashboard for the Costs goal | O1 | Koora has no salary or cost cards yet, so choosing Costs gives the Executive Overview | Add cost cards once payroll data comes in, and a template for them |
| Timing the wizard | O1 | The "under 3 minutes" goal isn't measured; sign-up is recorded but not when the wizard opened | Record the wizard's start as an activation step |
| Billing tab | O2 | The tab is a placeholder; there are no plans, invoices or payment details in Koora yet | Add plans and invoices when pricing is set |
| Dates in the chosen format and time zone | O2 | Preferences are stored, but dashboards and emails still show dates in UTC and the browser's format | Format dates and fiscal-year periods from the organisation's preferences |
| Plans and the plan filter | O5 | Every organisation shows as Pilot and the console has no plan filter, because Koora has no plans yet | Add the plan to the organisation with billing, then the filter |
| API errors and slowest routes | O5 | System health does not show request errors or slow routes; they are only in Vercel's logs and Sentry once its DSN is set | Read them from Sentry or Vercel's observability API into System health |
| AI cost per organisation | O5 | The console counts agent proposals but not tokens or cost; the AI client does not record usage | Record tokens per call in `@platform/ai` and show cost by organisation |
| Storage size | O5 | System health shows the database size but not the R2 bucket's | Read bucket usage from Cloudflare's API |
| Set-up help beyond starting a sync | O6 | A Set up grant lets the console start a sync; mappings and dashboards are still changed only inside the app | Console screens (or a support session in the app) for mappings and dashboards, each change logged under the grant |
| Downloading imported files under a grant | O6 | The console lists imported files but cannot open them | A signed, short-lived R2 link, logged as a view |
| Seeing the app as the organisation sees it | O6 | Support reads tables in the console, not the organisation's own dashboards | A read-only support session in the app, bound to the grant |
| Replying to support by email | O7 | Reply emails say replies are not read yet; customers answer in the app | Inbound mail (a Resend inbound address or similar) that adds the reply to its thread |
| Files other than screenshots, and screenshots on replies | O7 | Only the first message can carry an image, and only PNG, JPEG or WebP | Attachments on any message, with a virus scan for non-image files |
| Unread counts and in-app notices | O7 | Help shows each thread's status, but nothing marks a new reply as unread | Read markers per person, a badge on Help, and a count in the console nav |
| BambooHR checked against a live account | F4.4 | Built from BambooHR's API documentation and tested with recorded replies; no real BambooHR account has been connected | Connect a trial or pilot account, run a sync, and compare counts, managers and job history with BambooHR's own reports |
| BambooHR custom fields and time off | F4.4 | Only the fixed field list is read; custom fields, time off and compensation are not | Let an Owner choose extra non-sensitive fields (checked against the blocked list), and read time off for absence metrics |
| Platform role changes in the console log | O8 | Roles are given with the `platform-role` command, which is not a console action and is not logged there | Move role changes into the console (super admins) and log them |
| Legal review of terms and privacy policy | F1.8 | Written in-house from how Koora works; no lawyer has read them, and no company entity is named | Have a Kenyan lawyer review both before the first paid pilot; add the registered company name and address |
| Branch protection on `production` | F1.1 | Would block the current direct-push workflow; needs your decision | GitHub → Settings → Branches: require the **Type check, lint, test** check on `production` (and `staging` once work goes through PRs) |
| Sentry error tracking (web and worker) | F1.2 | Skipped on 11 Dec 2026 to move on to security work | Sentry project, DSN in Vercel and Heroku, org ID and job name tags, no personal data in payloads |
| Uptime check on `/api/health` | F1.2 | Skipped with Sentry | External monitor (e.g. UptimeRobot or Better Stack free tier) with email alert |
| Live sync check after encryption | F1.3 | The only production source (Google Sheets) was already in Error, so no sync could prove it | Delete and reconnect the Google Sheet, run a sync; connect Greenhouse or Airtable once and sync |
| End-to-end test of encryption against a local database | F1.3 | Local Postgres and Docker weren't running | Start Docker, connect a source locally, run the script, confirm sync |
| Heroku one-off dynos do nothing | F1.3 | `heroku run` and `run:detached` go from starting to complete in milliseconds with no output, even for `echo` | Check Heroku support / container stack settings; scripts run from a laptop meanwhile |
| Vercel Preview key covers only `staging` | F1.3 | CLI needed a branch for Preview | Add `CREDENTIALS_KEYS` for all Preview branches in the Vercel dashboard if other branches get previews |
| Live check of the AI privacy layer | F1.5 | Proven by unit tests with seed data only; local Postgres was down, so Ask Koora and card insights weren't run end to end | Run web locally with `AI_LOG_PROMPTS=true`, ask Ask Koora about a seeded employee by name and email, confirm the log shows only tokens and the reply shows the real name |
| Names the redactor can't know | F1.5 | Free text is checked against the organisation's own employee, candidate and user names; a person who isn't in Koora (an outside manager, a referee) is sent as typed. Unlabelled columns only swap "First Last"-shaped values | A small name-detection model, or a self-hosted model (Phase 5), if a customer needs a stronger guarantee |
| No Gemini fallback for customer data | F1.5 | When Groq is rate-limited, Ask Koora, insights and column mapping now fail ("AI is busy") instead of using Gemini | Move to a paid Gemini plan (then `GEMINI_ALLOW_CUSTOMER_DATA=true`) or a paid Groq tier if the limits bite |
| Tests for web routes and the other worker jobs | F1.6 | F1.6 covered the paths the PRD named (imports, connector sync, metrics); `apps/web` API routes and the `anomalyScan` and `detectColumns` worker jobs have no tests | Route tests with a mocked Clerk session against the test database; job tests in the same style as `processImport` |
| Branch coverage not enforced | F1.6 | Only the 70% line threshold is enforced; branch coverage is reported but not gated | Add a `branches` threshold to the three `vitest.config.ts` files once the numbers settle |
| Separate staging environment | Decision, 12 Dec 2026 | Chosen to run one production-ready environment for now. The `staging` branch's Vercel previews share production's database, Redis, storage and Clerk, and there is a single worker (`koora-worker`) | Once the final domain is in place: a staging database and Redis (free tiers such as Neon and Upstash), a second R2 bucket, the Clerk development instance and a staging worker, wired into Vercel's Preview variables |
| Rotate API keys and the database password | F1.4 | Deferred by you on 12 Dec 2026; the runbook is ready | Follow "Rotating secrets" in deployment.md for each key, ideally after the Clerk cutover |
| Live-model eval of the agent | F2.1 | The local `GROQ_API_KEY` returns 401 from Groq (revoked or rotated), so the recruitment prompt was only checked with a scripted model | Put a working key in `.env`, then `AGENT_EVAL=1 TEST_DATABASE_URL=… pnpm --filter @koora/agent exec vitest run agent.eval` |
| Source drawer for charts and tables | F2.9 | The drawer covers every single number (the five KPI cards and custom cards); charts and tables use other analytics functions and would need their own descriptions | Add descriptions for the trend, breakdown, funnel and hires-vs-attrition functions to `describeMetricSource` and a **Source** button in the chart header |
| Approved metrics in the card builder | F2.5 | Approved metrics reach dashboards through the agent; the manual custom card builder still lists only the built-in presets | Load `/api/metrics` in `CustomCardBuilder` and offer them next to the presets |
| Digest by WhatsApp or Slack | F2.6 | Email only; the content is channel-neutral (`buildDigest`) so another channel is a renderer plus a delivery call | Add a renderer and a sender next to `renderDigestEmail` in `apps/worker/src/jobs/weeklyDigest.ts`, and a channel choice in `DigestSettings` |
| Digest time zones | F2.6 | Day and hour are in UTC, like scheduled syncs and agent tasks | Store an organisation time zone and convert in `nextWeeklyTime` |
| Fix duplicates and unmapped values in Koora | F2.8 | Duplicates and unreadable values link to their source; only missing start dates are fixed in Koora, because a sync would overwrite other edits and deleting a person is not reversible | A merge that hides one record (needs a soft-delete column on `Employee` that syncs respect) and a value map per source (raw value → employment type) used by imports and syncs |
| Start dates set in Koora survive a sync | F2.8 | A start date set on the Data Quality page is overwritten if the source sends a different one later, and cleared if a re-import has none | Keep manual overrides in a separate column and prefer them in analytics |
| Custom fields from Greenhouse and other ATS connectors | F3.1 | Imports and Google Sheets/Airtable syncs keep unknown columns; Greenhouse syncs map a fixed set of fields | Read Greenhouse custom fields and map them through `ensureFieldDefinitions` with entity `application`, `pipelineRole` or `offer` |
| Manage custom fields | F3.1 | Fields are created by imports; there is no page to rename, retype or delete one | A settings page over `FieldDefinition` with undo, and a check for metrics that use a field before it is removed |
| Custom fields at scale | F3.1 | Metrics on custom fields are computed in memory over at most 50,000 rows | If an organisation outgrows it, a per-field value table Prisma can group on, still without raw SQL |
| Save a custom card as an org metric | F3.4 | Org metrics are added by approving an agent proposal (F2.5); a card built by hand stays on its dashboard | A "Save to metrics" action in the card builder posting to the registry, owner/admin only once F3.6 roles exist |
| AI-suggested join keys | F3.3 | The import suggests dimensions from column names alone; the AI is not asked | Add the dimension to the dataset advisor's answer, checked against the column types, as for labels |
| Value suggestions for aliases | F3.3 | Aliases are typed by hand; Koora does not point out near-matches such as "Kiambu Rd" and "Kiambu Road" | List each dimension's values across datasets and suggest likely pairs to confirm |
| Saved visuals library | Direction step 5 | A card can be copied with its dashboard, but not saved on its own for reuse | A `SavedVisual` per organisation holding the card config, a Save action on the card, and a Saved tab in the widget picker |
| Median, % of total and more chart roles | Direction step 5 | The field panel has value, two breakdowns, filters and period. There is no median or % of total, and no Size or Tooltip box, because no chart uses them yet | Add `median` to the aggregations, % of total as a display option, and the Size box together with bubble charts |
| Table calculations in formulas | Direction step 6 | A formula works on one record at a time, so it has no running total, share of total or change from the previous period | Work these out on the grouped result in `metrics.ts`, after the breakdown, as a choice on the card's value |
| Dashboard filters on calculated and linked fields | Direction step 6 | Both can filter their own card, but clicking a chart broken down by one does not filter the dashboard | Give these fields a filter key in `filterKeyFor`, and decide what cards on other datasets do with it |
| Longer chains of links | Direction step 6 | A card reads datasets one link away, formulas cannot read linked fields, and built-in relations (application to role, employee to manager) are not shown as links | Follow more than one link in `packages/analytics/src/links.ts`, refusing paths that could count a record twice |
| Server-side PDF | F4.3 | PDFs come from the browser's print dialog on a static page; no PDF file is generated or emailed by Koora | A headless browser in the worker (Playwright on a larger dyno or Vercel Functions) rendering `/dashboard/print`, needed for scheduled PDF reports |
| Source drawer in shared views | F4.3 | Shared and printed views hide the source drawer and "Explain this", which read with the viewer's own session | A public source endpoint under `/api/public/share` built from the stored widget, with Member access |
| Recent hires table in shared views | F4.3 | It lists people by name, so shared links show a placeholder instead | An option per link to include named tables, off by default, or a version with names redacted |
| Snapshot share links | F4.3 | Links are live: later edits to the dashboard and new data show up | Store the widget results at creation and serve those instead |
| Rate limiting on public share routes | F4.3 | Only wrong passwords are limited (lock after 10); views and widget queries are not rate limited | Per-IP limits on `/share` and `/api/public` (Vercel Firewall rules or Redis counters) |
| Audit of dashboard views in Koora | F4.5 | Exports, share-link opens and every change are logged; a signed-in person opening a dashboard is not, to keep the log readable | Log `dashboard.view` with a long dedupe window (e.g. once a day per person and dashboard) if a customer asks for it |
| Audit log export and person filter | F4.5 | The log is read in Koora only, filtered by kind and date | A CSV download (itself logged) and a filter by person; `listAuditEvents` already takes a `userId` |
| Background work in the audit log | F4.5 | Entries name the person who started something; scheduled syncs, finished imports and agent-task proposals made by the worker are not logged on their own | Call `recordAudit` with actor type `SYSTEM` from those worker jobs |
| Audit writes are best effort | F4.5 | A failed audit write is logged as a warning and dropped, so the change it describes still goes through | Write the entry in the same transaction as the change for the actions that matter most (deletes, role changes) |
| Logo upload | F4.2 | The report logo is an https URL to an image hosted elsewhere | Upload to R2 with a signed URL (as in F3.8) and serve it from a public path |
| Branded report delivery | F4.2 | The branded digest is emailed as HTML; no PDF is attached | Add a PDF attachment once server-side PDF exists |
| Template sync | F4.2 | Copying a dashboard is one-off: later changes to the source do not reach the copies | Store the source layout on each copy and offer "Update from template", with undo |
| Portable custom-field cards | F4.2 | Cards reading the source's own custom fields or datasets are copied as they are and show an error where no field has the same key | Map fields by key or label on copy, or let the person pick the matching field |
| Several removals per person | F4.2 | `removedFromOrganisationId` holds one organisation, so undoing a removal only works for the latest one | A per-membership `removedAt` instead of the single slot on `User` |
| Agency-wide view | F4.2 | An agency sees one client at a time; nothing compares clients side by side | A read-only roll-up across managed organisations where the person is a member, with Member access |
| Built-in employee and manager links | F3.3 | The employee ID and manager dimensions link only custom and dataset fields; employees' own ID and manager columns are not linked | Link `employee.externalId` and the manager relation once the registry can group by them |
| Cross-dataset filters by dimension | F3.3 | A shared dimension joins breakdowns; a filter still applies to one dataset only | Filter both parts of a ratio by one dimension value |
| Manage datasets | F3.2 | A dataset is created on import; there is no page to rename it, change its time column or grain, or delete it | A datasets page with undo, and a check for cards and metrics that use a dataset before it goes |
| Remove or replace one upload | F3.2 | Each upload adds rows; uploading the same file twice counts its rows twice. Rows are tagged with their source and import run, and purging the source removes them | Undo an upload by import run, and an option to replace a dataset's rows instead of adding |
| Datasets at scale | F3.2 | One file adds up to 50,000 rows, and metrics on datasets run in memory over at most 50,000 rows | The per-field value table noted for custom fields, still without raw SQL |
| OAuth sign-in for REST APIs | D1.3 | Each API runs OAuth its own way; key, bearer and basic sign-in cover most HR and ATS APIs | A client ID, secret and token address per source, with token refresh stored encrypted |
| Change a REST API's settings | D1.3 | The address, sign-in and paging are set when connecting; changing them means connecting again | An edit form that keeps the source, its mapping and its history |
| REST APIs that need POST or a body | D1.3 | Koora sends GET only | A method and a JSON body, with the same address checks |
| Live check of a REST API with a sign-in | D1.3 | Checked live against an open test API only | Connect a real HR or ATS API with a key, map it and run a scheduled sync |
| Add to pushed rows instead of replacing them | D1.3 | Each push holds every row and replaces the last | An append mode keyed on a row ID, for systems that send only what changed |
| Pushes over 4 MB | D1.3 | Vercel caps a request body at 4.5 MB, so a push is at most 4 MB | A signed upload address for large pushes, as file uploads have |
| Live check of several Airtable tables | F3.2 | Tested with stand-ins for Airtable only | Connect a real base, read a people table and another table with linked records, change a row and sync |
| Live check of several Google Sheets | F3.2 | Tested with stand-ins for Google only | Connect two real spreadsheets, read a people tab and another tab, change a row and sync |
| One person in two people sheets | F3.2 | Rows match people within one source, so someone in two sheets counts twice; the tab window warns about it | Match on email or employee ID across sources, with a review step |
| Move an account between organisations | F3.6 | An invite to an email that already belongs to another Koora organisation is refused | A leave-organisation action, or accepting an invite that moves the person with a confirmation, keeping their own dashboards |
| Suggest restricting salary-like fields | F3.6 | Only `offer.baseSalary` is restricted built in; a custom "bonus" or "pay" column stays visible until an Owner or Admin restricts it | Flag custom fields whose names look like pay when an import creates them, and restrict them by default |
| Members' view of guarded pages | F3.6 | Members are refused by the API with a clear message, but some pages (data sources, shared dimensions, data quality) still show buttons that will be refused | Hide or disable those controls when `canManage` is false, as Settings → Team already does |
| Role-scoped dashboards | F3.6 | Every dashboard is visible to everyone in the organisation | Per-dashboard sharing with Owner, Admin or named people |
| Edit a dataset's columns after import | F3.5 | A file imported as a custom dataset (F3.2) has no column mapping to change; the edit is refused | Let the dataset's column types and names be edited, and re-import its file into the same dataset |
| Greenhouse mappings | F3.5 | Greenhouse syncs map a fixed set of fields, so there is no mapping to edit | Arrives with Greenhouse custom fields (see the F3.1 row above) |
| Keep manual edits through a re-import | F3.5 | Re-reading a source overwrites mapped fields, so a value changed in Koora since the last import is replaced by the file's | Record which fields were edited by hand and skip them on re-import, or show a list of the changes before saving |
| Stream large files in the worker | F3.8 | The worker reads a whole file into memory, so Excel is capped at 10 MB and a 50 MB CSV runs close to the Eco dyno's 512 MB | Parse CSV as a stream and write rows in batches; read Excel row by row, then raise the Excel cap |
| Undo an organisation deletion | F3.9 | Deleting an organisation removes everything at once, confirmed only by typing its name, which breaks the "everything reversible" rule on purpose: deletion is what the Owner asked for | A grace period: mark the organisation for deletion, hide it, and delete it after 7 days unless the Owner restores it |
| Clerk sign-in accounts on deletion | F3.9 | Deleting an organisation removes members' Koora accounts but not their Clerk sign-ins, so they can sign in again into a new, empty organisation | Offer to delete the Owner's Clerk user too, through the Clerk API, once accounts span more than one product |
| Deleted data in database backups | F3.9 | Rows deleted from Postgres stay in Heroku's backups until those roll off | State the backup window in the privacy policy once backups are configured, and keep it within the 30 days promised there |
| SeamlessHR connector | F3.7 | Public docs exist (docs.seamlesshr.com: `GET https://api.seamlesshr.app/v1/employees`, headers `x-client-id` and `x-client-secret`, `page` and `limit`), but keys are issued only by emailing SeamlessHR support, so there is nothing to build or test against. Its employee records also carry religion, salary, bank and pension fields | Ask SeamlessHR for sandbox keys and whether a customer's admin can request keys for a third party; then build it on the adapter interface, reading only the non-sensitive fields |
| Workpay connector | F3.7 | Workpay's integrations page says it has a REST API with OAuth 2.0, but its docs and sandbox are given only during implementation, through sales; no public docs, base URL or endpoints | Ask Workpay (Contact Sales) for API docs, sandbox access and read-only employee access for a third-party analytics app |
| JazzHR connector | F3.7 | JazzHR's API docs could not be reached (www.jazzhr.com/api returned 404, apidocs.jazzhr.com does not resolve), so the endpoints and key setup are unconfirmed | Find the current docs through a JazzHR account (API key under its settings), then build jobs and applicants like Greenhouse |
| Per-person dashboard sharing | O3 | A Viewer sees every dashboard in the organisation, read only; there is no way to show a Viewer only some of them | A `DashboardShare` (layout, user) table checked by the dashboard page and the widget queries for Viewers, managed from the dashboard menu |
| Organisations with several Owners | O3 | Organisations set up before O3 may have more than one Owner. Nothing adds new ones, and the Owner can demote or remove a co-Owner, but none are changed automatically | Ask each such organisation which Owner stays, or demote all but the earliest with a one-off script |
| Ask Koora for Viewers | O3 | Viewers can explain a card but not chat with Ask Koora, since its answers can include changes to dashboards | A read-only Ask Koora mode that answers questions without proposing changes |
| Ownership offer emails | O3 | The Admin sees the offer as a banner under Settings → Team; no email is sent | Email the Admin when the offer is made, and the Owner when it is accepted or declined |
