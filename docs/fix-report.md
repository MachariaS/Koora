# Koora fix report

Report date: 2026-12-26

Koora’s workforce numbers are right, but it is not ready for clients: imports hang, hiring data has no route into the hiring cards, and all three Ask Koora modes fail. This report covers 20 fixes from testing [koorahr.me](https://koorahr.me/dashboard) and reading the code at commit `6815460`. Two are already written in `koora-import-fix.patch`.

## Fix list

| ID | Problem | Priority | Phase | Status |
|---|---|---|---|---|
| K1 | Imports and Sync now hang | 1 | 1 | In patch |
| K2 | IDs import as -1 | 1 | 1 | In patch |
| K3 | Hiring data cannot reach the hiring cards | 1 | 2 | Not started |
| K4 | The agent cannot run on the current AI plan | 1 | 3 | Not started |
| K5 | Ask gives wrong answers | 1 | 3 | Not started |
| K6 | Build a metric always fails | 1 | 3 | Not started |
| K7 | Cards show 0 when there is no data | 2 | 2 | Not started |
| K8 | The source panel is squashed inside its card | 2 | 4 | Not started |
| K9 | Reversed dates are accepted | 2 | 4 | Not started |
| K10 | A failed source says Active | 2 | 1 | Not started |
| K11 | Hard to use on a phone | 2 | 4 | Not started |
| K12 | An expired session looks like missing data | 2 | 1 | Not started |
| K13–K20 | Polish | 3 | 4 | Not started |

## Before you code

Imports are blocked by a setting, not only by code, so do these first.

1. Copy the current Redis address to Vercel, then redeploy. Heroku updates its own copy when the password changes; Vercel’s is pasted by hand. This is the likely cause: a stale password reproduces the hang exactly, but the live Vercel value has not been checked.

```bash
heroku config:get REDIS_URL -a koora-worker | scripts/set-secret.sh REDIS_URL web
```

2. Press **Sync now** on Jobs. If it still hangs, read the Vercel log for `/api/connectors/[id]/sync` before going further.
3. Apply `koora-import-fix.patch` on a branch from `main` (it was built on commit `6815460`) and run your usual checks.

```bash
git checkout -b fix/import-queue-hang
git am koora-import-fix.patch
pnpm install && pnpm run ci
```

4. Check the Application ID column in Stage History. If it shows negative numbers, delete that source and import the tab again with IDs set to Text.

## Priority 1: blocks a client from using Koora

### K1. Imports and Sync now hang (in the patch)

**Cause.** The web app’s Redis client uses `maxRetriesPerRequest: null`, which retries for ever. Any bad address or password leaves the request waiting until the server gives up. The dataset is saved before the job is queued, so each failed try leaves an empty dataset behind.

**Files.** `apps/web/lib/queues.ts`, and the routes that call `getImportQueue()`.

**Change.** Fail within about 8 seconds, return a 503 with a plain message, and check the queue before saving anything. A retry offers the empty dataset again.

**Done when.** With a wrong `REDIS_URL`, Sync now shows an error in under 10 seconds and no dataset is created.

### K2. IDs import as -1 (in the patch)

**Cause.** `inferCustomType` and `coerceCustomValue` strip three capital letters as a currency code. `APP-0001` becomes `-0001`, which reads as the number -1.

**Files.** `packages/db/src/customFields.ts`, `apps/worker/src/lib/datasetSuggestions.ts`.

**Change.** Strip the code only before a space, digit or decimal point. The AI may no longer turn a text column into a number.

**Done when.** Every ID column in the sample sheet is proposed as Text, and `KES 1,500` still reads as 1500.

### K3. Hiring data cannot reach the hiring cards

**Cause.** Offer Acceptance, Avg Time to Fill, Hiring Pipeline and Open Roles read three database tables: `PipelineRole`, `Application` and `Offer`. Only the Greenhouse connector fills the first two, and nothing but the demo seed ever writes an offer. A sheet, CSV or Airtable import can become only people or a dataset, so these cards stay empty even after a perfect import.

**Files.** `apps/worker/src/jobs/processImport.ts`, `apps/worker/src/lib/mappingSuggestions.ts`, `apps/web/app/(app)/imports/[id]/map/page.tsx`, `packages/connectors/src/connectors/greenhouse.ts`, `packages/db/prisma/schema.prisma`.

**Change.**

- Add import types beside People and Dataset: Jobs, Applications and Offers.
- Match rows by external ID: an application to its job, an offer to its application, a candidate name from the Candidates tab.
- Store an external ID on `Offer`, and a data source on `Application` and `Offer`, so a second sync updates rows instead of adding them.
- Make `Application.candidateName` optional, or fill it later from Candidates. The Applications tab has only a Candidate ID.
- Add offers to the Greenhouse sync, and fetch applications for closed jobs too. It reads only open jobs today, so the hiring history is missing.

**Done when.** The sample sheet gives the hiring numbers listed under Numbers to test against, on both the dashboard and the monthly report.

### K4. The Ask Koora agent cannot run on the current AI plan

**Cause.** Two separate limits.

- **Size.** The fixed instructions and 17 tool descriptions come to 33,718 characters, roughly 8,000 tokens, before any question. Groq’s free plan allows [8,000 tokens a minute](https://console.groq.com/docs/rate-limits) for `openai/gpt-oss-120b`. `add_widget` and `update_widget` alone take 15,300 characters.
- **Time.** The route stops at 60 seconds (`maxDuration = 60`) while the loop allows 12 model calls. When the server cuts it off, the browser shows “The agent stopped without an answer.”

**Files.** `apps/web/app/api/agent/route.ts`, `packages/agent/src/tools.ts`, `packages/ai/src/toolLoop.ts`, `packages/ai/src/providers.ts`.

**Change.**

- Move to a paid Groq plan, or another provider with a higher limit. No code change makes a 12-step loop fit in 8,000 tokens a minute.
- Send only the tools a request needs, and share one widget schema between add and update. Aim for under 3,000 tokens of fixed text.
- Give the loop a deadline of about 50 seconds, then return what it has with a clear message.
- On a 429, wait for `retry-after` if it fits the deadline. Otherwise say how long to wait.

**Done when.** “Add a bar chart of leavers by department for the last 12 months” previews a chart in under 60 seconds, five times out of five.

### K5. Ask gives wrong answers

**Cause.** The prompt holds seven fixed numbers for the last 90 days. The attrition figure is labelled `attritionRatePct` with no period, so the model read 2.1% as yearly and said about 1 person left. The true answer is 5. It cannot see the dashboard’s filters or look anything up.

**Files.** `apps/web/app/api/copilot/route.ts`.

**Change.**

- Answer through the agent’s read-only tools (`run_metric`, `describe_fields`, `find_values`) instead of fixed numbers.
- Pass the dashboard’s dates and filters, and have each answer state its period.
- As a stopgap, rename the field to `attritionRatePctLast90Days` and tell the model never to convert periods.

**Done when.** “How many people left in the last 12 months, and from which departments?” returns 5: Finance 1, Engineering 1, Marketing 1, Operations 1 and People 1.

### K6. Build a metric always fails

**Cause.** The model writes `null` for fields it leaves out. `metricConfigSchema` marks them `.optional()`, which accepts a missing field but not `null`. People see “Expected string, received null”.

**Files.** `apps/web/app/api/insights/route.ts` (`handleSuggest`), `packages/analytics/src/metrics.ts`.

**Change.**

- Remove `null` values, at every level, before validating.
- Ask the provider for JSON output, and retry once with the validation error if it still fails.
- Raise `max_tokens` from 400, since a ratio with filters can be cut off.
- Show “Koora couldn’t build that. Try describing it another way.” and keep the detail in the logs.

**Done when.** “Count of leavers” and “Percentage of active employees who are contractors” both return a preview. The second should be 22.9% (11 of 48).

## Priority 2: misleads people or gets in their way

### K7. Cards show 0 when there is no data

**Cause.** `getTimeToFill` and `getOfferAcceptanceRate` return `0` when nothing matches, and the Hiring Pipeline chart draws an empty grid. Reports already return `null` and show “—”.

**Files.** `packages/analytics/src/index.ts`, `apps/web/components/analytics/KpiCard.tsx`, `apps/web/components/analytics/PipelineFunnelChart.tsx`.

**Change.** Return `null`, show “—” with “No offers in this period”, and give the funnel an empty message with a link to Data Sources. Check every caller: the copilot runs `.toFixed(1)` on the acceptance rate and would crash on `null`. A true 0% must still show as 0%.

### K8. The “Where this number comes from” panel is squashed inside its card

**Cause.** `MetricSourceDrawer` uses `position: fixed` but is drawn inside a dashboard card. The grid moves cards with a CSS transform, so “fixed” means fixed to the card.

**Files.** `apps/web/components/dashboard/MetricSourceDrawer.tsx`.

**Change.** Wrap it in `createPortal(…, document.body)`, as `ExplainDrawer.tsx` already does. `AICopilot.tsx` and `VersionHistory.tsx` also sit about 23 px too low and lose their last line, so give them the same treatment.

### K9. Reversed custom dates are accepted

**Cause.** The date boxes set `min` and `max`, which a typed value ignores. Apply only checks that both are filled in.

**Files.** `apps/web/components/analytics/FilterBar.tsx`, and where the dashboard reads `from` and `to` from its address.

**Change.** Disable Apply when From is after To, with “The start date must be before the end date.” Swap or reject reversed dates in a link as well.

### K10. A source says Active after every row failed

**Cause.** `processImport` marks the import as failed, then always sets the source to `ACTIVE` with a new sync time.

**Files.** `apps/worker/src/jobs/processImport.ts`, about lines 244 to 264.

**Change.** If every row failed, set the source to `ERROR`, fill `lastSyncError` and leave `lastSyncedAt` alone. If only some failed, keep it active and show the number of failed rows.

### K11. Koora is hard to use on a phone

**Cause.** The header keeps the logo, organisation switcher, menu, Help and Sign out on one line, so the menu is squeezed off the screen. The dashboard grid always has 12 columns.

**Files.** `apps/web/components/nav.tsx`, `apps/web/components/dashboard/DashboardCanvas.tsx`.

**Change.** Use a menu button below about 900 px. Below 640 px, show one card per row, with number cards two per row. Never save the phone layout over the desktop one.

**Done when.** At 375 px wide there is no sideways scrolling, every page can be reached, and the department chart shows its bars.

### K12. An expired session looks like missing data

**What happened.** `/api/workspaces` and `/api/data-sources` sometimes answered 404. Data Sources then showed no sources, although all 14 were still there.

**Likely cause.** `auth.protect()` in the middleware answers 404 to API calls once the short session token has expired. `fetchSources` ignores any failed answer.

**Files.** `apps/web/middleware.ts`, `apps/web/app/(app)/data-sources/page.tsx`, `apps/web/components/OrganisationSwitcher.tsx`.

**Change.** Answer 401 with JSON for API calls without a session. In the browser, refresh the session and retry once, then show “Couldn’t load your sources. Try again.”

## Priority 3: polish

| ID | What is wrong | Where | Fix |
|---|---|---|---|
| K13 | The department filter ignores Escape | `FilterBar.tsx`, `DeptDropdown` | Close on Escape and return focus to the button |
| K14 | “Headcount over the last N months” shows a literal N | `packages/agent/src/widgets.ts`, line 174 | Use the card’s real number of months |
| K15 | “Customer Success” is cut off in the department chart | `DepartmentBreakdownChart.tsx`, axis width 110 | Size the axis to the longest name |
| K16 | The “Danger zone” tab is cut off on a wide screen | `settings/page.tsx`, the tab bar | Let the tab bar use the full page width |
| K17 | Dates ignore the DD/MM/YYYY setting, and times mix UTC and local | `toLocaleString()` calls across `apps/web` | One date helper that reads the organisation’s date format and time zone |
| K18 | Add widget opens a panel whose close button has no label | `WidgetPicker.tsx` | Add `role="dialog"` and `aria-label="Close"` |
| K19 | A new widget is added below the fold with no sign it worked | `DashboardCanvas.tsx` | Scroll to it and highlight it briefly |
| K20 | An unknown address shows a bare 404 with no menu or link back | `apps/web/app` | Add a `not-found.tsx` with a link to the dashboard |

## Numbers to test against

These come straight from the [Koora Sample sheet](https://docs.google.com/spreadsheets/d/1p2Mrm-tMGZ8aP2lhdU2T0EWQVrJOfL8N3g-3qsXwFZ8/edit), not from Koora. “Last 12 months” means 26 Dec 2025 to 26 Dec 2026, so set those dates by hand when you test later.

| Measure | Period | Expected | Koora on 23 Dec |
|---|---|---|---|
| Headcount | Today | 48 | 48 |
| Hires | Last 12 months | 8 | 8 |
| Leavers | Last 12 months | 5 | 5 in reports, “about 1” from Ask |
| Attrition | Last 12 months | 10.75% | 10.75% |
| Offer acceptance | Last 12 months | 57.14% (8 of 14) | 0% |
| Offer acceptance | All time | 56% (14 of 25) | No figure |
| Time to fill | Last 12 months | 50 days (8 roles) | 0 days |
| Time to fill | All time | 51 days (14 roles) | No figure |
| Open roles | Today | 6 roles, 9 positions | 0 |
| Average rating | 2026 H1 | 2.95 (41 reviews) | Not imported |

**Rows per tab after a full import:** Employees 60, Departments 8, Locations 8, Employment Events 113, Compensation 266, Time Off 140, Performance Reviews 191, Jobs 22, Pipeline Stages 12, Candidates 812, Applications 874, Stage History 591, Interviews 149, Offers 25.

**Applications by current stage:** Applied 576, Screen 135, Assessment 52, Interview 63, Panel 23, Offer 11, Hired 14.

**Import order for datasets:** Jobs, then Applications, then Offers, Interviews and Stage History. Koora suggests a link only when the matching dataset is already loaded. In Compensation, Time Off, Performance Reviews and Employment Events, mark Employee ID as shared.

## Prompts for Claude Code

Run one phase at a time, and merge it before starting the next. Save this report in the repo as `docs/fix-report.md` first, so each prompt can point to it.

### Phase 1: imports and IDs (K1, K2, K10, K12)

```text
Read docs/fix-report.md, items K1, K2, K10 and K12. K1 and K2 are already on the branch fix/import-queue-hang; review that diff first and list anything you would change before editing.

Then fix K10 and K12. Keep existing behaviour for imports where only some rows fail. Add tests for: every row failed, some rows failed, and an API call without a session. Update CHANGELOG.md. Run pnpm run ci and show me the results. Do not touch anything outside these items.
```

### Phase 2: hiring data (K3, K7)

```text
Read docs/fix-report.md, items K3 and K7, and "Numbers to test against". First write a short plan: the schema changes, the migration, how each import type matches its rows, and what happens on a second sync. Stop and wait for my approval.

After approval, build Jobs, Applications and Offers as import types, add offers and closed-job applications to the Greenhouse sync, then make empty hiring cards show a dash. Importing the same sheet twice must not create duplicates. Add a test that loads the sample rows and checks the expected hiring numbers. Update CHANGELOG.md and docs/deployment.md with the migration.
```

### Phase 3: AI (K4, K5, K6)

```text
Read docs/fix-report.md, items K4, K5 and K6. Start with K6, then K5, then K4.

For K4, add a test that fails if the fixed prompt and tool definitions go over 12,000 characters. The run must always end with a result or a clear error before the 60 second limit. Keep the PRD rules: no raw SQL, and names, emails and employee IDs stay redacted. Use a mocked provider in tests, and give me a script to run the five "Done when" questions against the real provider.
```

### Phase 4: interface (K8, K9, K11, K13 to K20)

```text
Read docs/fix-report.md, items K8, K9, K11 and K13 to K20. Fix K8, K9 and K11 first, one commit each. For K11, saved desktop layouts must not change when someone opens a dashboard on a phone. Check 375, 768 and 1440 px and show me a screenshot of the dashboard, Data Sources and Settings at each size.
```

## What has been checked

**Works:** sign-in with an email code, date presets, the department filter, dashboard templates, adding and saving a widget, monthly and quarterly reports, the print view, the data quality question, and nightly Employee syncs. Headcount, hires, leavers and attrition agree between the dashboard, the reports and the sheet.

**Not tested:** new connections (Greenhouse, Airtable, BambooHR, REST API), CSV upload, creating a share link, sending or scheduling reports, team invites, support messages, saving settings, the admin console and sign-out.

**Tests on the patch:** all 417 web tests passed, as did the 47 worker tests that ran; 68 worker tests need a database and were skipped. One analytics test, `sources.test.ts`, fails with and without the patch. These ran with a stand-in for the Prisma client, so run them again on your machine.

**Left over in the live app:** a dashboard called “TEST - Claude QA”, and two empty datasets, Applications and Jobs. Reuse the datasets when you import, and delete the dashboard when you no longer need it.
