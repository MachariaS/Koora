# Koora features to build first

Dec 31, 2026 · Macharia

Build these one at a time, in this order. Each one extends something Koora already has, and together they make it a tool an HR team can use without an analyst.

## Build order

K numbers point to the Koora fix report.

| ID | Feature | Builds on | Size | Priority | Status |
| --- | --- | --- | --- | --- | --- |
| F1 | Fix the panels, dates and small rough edges | Dashboard screens (K8, K9, K13–K16, K18–K20) | Small | First | To review |
| F11 | Ten more chart types | Custom cards and their chart menu | Large | First | To review |
| F12 | Connect to as many HR systems as possible | The REST API and BambooHR connectors | Large | First | To review |
| F2 | Work properly on a phone | Header and dashboard grid (K11) | Medium | First | To review |
| F3 | Limit people to their own departments | Roles and restricted fields | Large | First | To review |
| F4 | Set up a whole workbook in one go | The tab chooser and import types | Large | Next | To review |
| F5 | Ready-made cards for performance, pay and leave | Your own datasets and custom cards | Large | Next | To review |
| F6 | Setup checklist on the dashboard | Sign-up wizard and activation tracking | Small | Next | To review |
| F7 | Weekly hiring report | Monthly and quarterly reports | Medium | Next | To review |
| A1 | Watch the numbers every night | Chart insights and the worker’s scheduled jobs | Medium | Next | To review |
| A2 | Monday briefing | A1, the weekly digest and report commentary | Medium | Next | To review |
| A3 | Investigate a “why” question | Explain from any point, Ask, F3 and F5 | Large | Next | To review |
| A4 | Forecast and what-if | The chart insights forecast | Medium | Next | To review |
| A5 | Write the board report | F4, prepared reports and report commentary | Large |  | To review |
| A6 | Suggested actions and follow-up | A1–A3 | Medium |  | To review |
| A7 | Data steward | The data quality check | Medium |  | To review |
| F8 | Dates and times in the organisation’s own format | Organisation preferences (K17) | Medium | Before charging | To review |
| F9 | Error alerts and uptime checks | The health check page | Small | Before charging | To review |
| F10 | 30-day trial, with accounts activated by hand | The super admin console | Medium | Before charging | To review |

## Before you build

Imports were still blocked when tested on 30 December, so clear that first. F4, F5, F7 and F12 cannot be checked without imported data.

1. Copy the current Redis address to Vercel, then redeploy:

```bash
heroku config:get REDIS_URL -a koora-worker | scripts/set-secret.sh REDIS_URL web
```

2. Press **Sync now** on Jobs. It should start without the “could not reach its import service” message.
3. Import Jobs, then Applications, then Offers. Compare the hiring cards with “Numbers to test against” in the fix report.
4. On the Employees source, open **Edit mapping** and map Manager ID. The sheet has a manager for 45 of 60 people, but Koora shows none.
5. Export this doc as Markdown and save it in the repo as `docs/feature-list.md`. Every prompt below reads it.

**How to use each feature below.** Review it, change what you disagree with, then paste its prompt into Claude Code. Each prompt asks for a plan first and waits for your approval.

## Build first

These five decide whether an HR lead trusts Koora in the first ten minutes, and whether it is safe to show them real data.

### F1. Fix the panels, dates and small rough edges

**Why.** These are the faults a new client meets first.

**What exists now.** The “Where this number comes from” panel opens at 288 × 176 px inside its card. Dates running backwards are accepted and show wrong numbers. An unknown address shows a bare 404.

**What to build.**

- Side panels that open at full height on the right of the screen: the source panel, Ask Koora, History and Add widget.
- A warning, and a disabled Apply button, when the start date is after the end date. A link with reversed dates should swap them.
- A 404 page with the Koora logo and a link to the dashboard.
- The department filter closes on Escape.
- Long department names show in full, and the “last N months” text is replaced.
- A newly added card scrolls into view and is highlighted for a moment.
- The Settings tab bar uses the full page width, so “Danger zone” is not cut off.

**Done when.** Every item above works on My Dashboard, and clicking inside a side panel never triggers the card behind it.

```text
Read docs/feature-list.md, feature F1, and docs/fix-report.md items K8, K9, K13 to K16 and K18 to K20. First list the files you will change and how, then stop and wait for my approval.

After approval, make one commit per item. Add tests for the date check and for reversed dates in a link. Do not change anything outside these items. Update CHANGELOG.md, run pnpm run ci and show me the results.
```

### F11. Ten more chart types

**Why.** Koora can draw bars, columns, lines, areas, donuts, stacked charts and pivot tables. HR teams also need to see drop-off, spread and patterns, which those show poorly.

**What exists now.** Custom cards offer 12 ways to draw a result, and hide any that do not suit the data. The hiring funnel is a separate fixed card.

**What to build.** Three steps, so you can stop after any of them:

| Step | Chart | What it answers |
| --- | --- | --- |
| 1 | Heatmap | Which departments lose people in which months? |
| 1 | Funnel | Where do candidates drop out? |
| 1 | Gauge | How close are we to the target? |
| 1 | Treemap | How is headcount split across many teams? |
| 2 | Columns with a line | Did hires and attrition rate move together? |
| 2 | Waterfall | How did headcount get from January to June? |
| 2 | Cohort grid | How many of each month’s hires are still here? |
| 3 | Histogram | How are pay, tenure or time to fill spread? |
| 3 | Box plot | How does the pay range differ by level? |
| 3 | Scatter | Do higher ratings go with higher pay? |

Step 1 draws numbers Koora can already work out. Step 2 needs a card to hold two measures, or several linked ones. Step 3 needs values for each person, not only totals.

**Watch for.** A dot or an outlier in step 3 can reveal one person’s pay or rating. Pay charts are for Owners and Admins only, small groups are hidden, and dots carry no names. Use the same smallest group size as F5.

**Done when.** Each chart appears in the chart menu only when the data suits it. It looks right on the dashboard, in a PDF and on a share link, and Ask Koora can create it.

```text
Read docs/feature-list.md, feature F11, and packages/agent/src/visual.ts. First write a plan: for each of the ten charts, the data it needs, when it is unavailable and the reason shown, and how it appears in PDFs, share links and Ask Koora. Say what step 2 and step 3 need from the query code. Stop and wait for my approval.

After approval, build step 1 only and show me each chart with the sample data, then wait before step 2, and again before step 3. Extend the existing visual spec and Recharts rather than adding a second chart system or library. Every chart needs clear colours for colour-blind readers, keyboard access and an empty state. In step 3, never send names or single-person values to the browser when the group is too small. Add tests, update CHANGELOG.md and run pnpm run ci.
```

### F12. Connect to as many HR systems as possible

**Why.** Easy connections are the main promise of Koora. Building one connector at a time will never keep up.

**What exists now.** Koora connects to BambooHR, Greenhouse, Google Sheets, Airtable, files, any JSON API and a push address. BambooHR has not been tried on a real account. The JSON API connector works widely, but the client must know API addresses, paging and field names.

**What to build.** One “Connect your HR system” page with a search box, and two ways behind it:

1. **Ready-made templates for local and simple systems.** A template is a settings file for the JSON API connector: address, sign-in type, paging, field mapping and blocked fields. The client picks the system and enters a key. Adding another system means adding a template, not a new connector.
2. **One outside service for the global systems.** A single connector to a service that already links to many HR systems, such as Workday, SAP SuccessFactors, Sage HR and Zoho People. The client signs in through its window.

A system on neither list shows **Request this system**, which sends you a message, and offers a spreadsheet or the push address meanwhile.

**Which outside service.** Start with Merge, because three clients are free. Keep the code able to switch, because the price jumps at the fourth.

|  | [Merge](https://www.merge.dev/pricing) | [Truto](https://truto.one/pricing) |
| --- | --- | --- |
| HR systems | [86](https://unified.to/blog/best_unified_api_for_hris_integrations_in_2026) | [41](https://truto.one/unified-apis/hris/) |
| Free | 3 client connections | 25 client connections and 25,000 calls a month |
| After that | $650 a month for up to 10, then $65 each | $5 per 100,000 calls |
| One common format for all systems | Included | $499 a month extra |
| Keeps a copy of employee data | [Yes](https://unified.to/blog/best_unified_api_for_hris_integrations_in_2026) | [No, by default](https://unified.to/blog/best_unified_api_for_hris_integrations_in_2026) |

Prices checked on 31 December 2026. System counts and data storage come from a competitor’s comparison, except Truto’s count, so confirm them before signing up.

**First templates.** Build SeamlessHR first. [Its API](https://docs.seamlesshr.com/reference/api-structure) covers employees, performance, leave and payroll, and has a test address. Workpay follows once it gives you access. Merge’s HR list did not show either.

**What only you can do.**

- [ ] Email SeamlessHR support for test keys, and ask whether a client’s admin can request keys for Koora.
- [ ] Ask Workpay sales for API documents and test access.
- [ ] Open a free Merge account. Its test systems are available for the first 60 days only, so wait until Claude Code’s plan is approved.
- [ ] Get one BambooHR trial account to check the existing connector.

**Watch for.** HR systems hold religion, bank details, ID numbers and health data. Koora must never request or store them, whichever route is used, and those fields should be switched off inside the outside service too. Clients must be told in the privacy policy that the service handles their data.

**Done when.** An HR admin finds their system, connects it and sees headcount without knowing what an API is. A second template can be added without changing the connector code. The outside service can be turned off without breaking other sources.

```text
Read docs/feature-list.md, feature F12, and the SeamlessHR, Workpay and BambooHR rows in docs/prd-next-phases.md. First write a plan: the template format, how templates reuse the REST API connector, a provider interface so Merge can be replaced, how records from both map to Koora's people, the blocked fields, how keys are sealed, and what happens when a connection expires. Check Merge's and SeamlessHR's current documentation and list anything you could not confirm. Stop and wait for my approval.

After approval, build in this order, stopping after each: the template format with SeamlessHR against its test address, the search page with Request this system, then Merge behind a feature flag. Never invent an endpoint: if the documentation or keys are missing, leave that system as Request. Show me in the admin console how many Merge connections are in use, and refuse a new one past a limit I set, so I am never charged by surprise. Test with recorded replies, and prove that blocked fields are never stored. Update CHANGELOG.md, docs/deployment.md and the privacy policy, then run pnpm run ci.
```

### F2. Work properly on a phone

**Why.** Directors open links on their phones. Today the page lays out 1,224 px wide on a 375 px screen.

**What exists now.** The header keeps everything on one line, and the dashboard always uses 12 columns.

**What to build.**

- A menu button that replaces the header links whenever they do not all fit, including on small laptops.
- On a phone, one card per row, with number cards two per row, in the same reading order as the desktop.
- Viewing only on a phone: Edit layout is hidden there.
- Readable pages for Reports, Data Sources and Settings at 375 px.

**Watch for.** The dashboard saves its layout by itself. Opening it on a phone must never overwrite the desktop arrangement.

**Done when.** At 375, 768 and 1440 px there is no sideways scrolling and every page can be reached. A dashboard opened on a phone looks unchanged on the desktop afterwards.

```text
Read docs/feature-list.md, feature F2, and docs/fix-report.md item K11. First explain how you will keep the phone layout from ever being saved over the desktop one, then stop and wait for my approval.

After approval, build the header first and the dashboard second, one commit each. Add a test proving the saved layout is unchanged. Show me screenshots of the dashboard, Reports, Data Sources and Settings at 375, 768 and 1440 px. Update CHANGELOG.md and run pnpm run ci.
```

### F3. Limit people to their own departments

**Why.** HR data is sensitive. A head of Sales should not see Finance’s leavers or ratings. Without this, clients can only share Koora with people cleared to see everything.

**What exists now.** Four roles, and restricted fields that only Owners and Admins can see. Nothing limits which departments a person sees.

**What to build.**

- In Settings → Members, an Owner or Admin picks “All departments” or chosen ones for each Member or Viewer. The same choice appears when inviting someone.
- Every number, chart, table, filter list and PDF then covers only those departments.
- Pages that cover the whole organisation are closed to a limited person: Reports, Data Sources, Imports, Ask Koora, Explain and the agent’s history.
- A line on the dashboard saying which departments they are seeing.
- Every change is recorded in the audit log and can be undone.

**Rules to agree before building.**

| Situation | Suggested rule |
| --- | --- |
| A limited person filters by another department | Show nothing, never that department |
| A card uses data with no department | Hide it, and say why |
| Someone is removed, then restored | Their limit comes back with them |
| A Member becomes an Admin | The limit stops applying |
| The weekly digest, scheduled reports and scheduled agent tasks | Never sent to, or run for, a limited person |
| Share links | Only Owners and Admins create them, and they show the whole dashboard |

**Watch for.** Totals can leak even when names do not. Row counts in the source panel, values in filter lists and department spellings (“Eng” and “Engineering”) all need the same limit.

**Done when.** A Member limited to Sales sees only Sales on every card, and is refused every page and API that covers the whole organisation. An automated test checks each of those.

```text
Read docs/feature-list.md, feature F3. This is a security feature. First write a plan: where the limit is stored, the migration, the one place it is applied when numbers are read, and a list of every page, API route, email and background job that returns organisation data, with what each will do for a limited person. Stop and wait for my approval.

After approval, extend the existing access rules for restricted fields rather than adding a second system. If something cannot be limited, refuse it. Write the tests against a real test database. Update CHANGELOG.md and docs/deployment.md with the migration, then run pnpm run ci.
```

## Build next

These four are where Koora can beat a general tool like Power BI for an HR team.

### F4. Set up a whole workbook in one go

**Why.** Your sample workbook has 14 tabs. Setting up each one on its own page is where a new client will give up.

**What exists now.** You can tick several tabs at once and mark each as People or Other data. Koora already suggests jobs, applications and offers, the column for each field, and links between datasets. But every tab still has its own setup page, and the import order matters.

**What to build.**

- One review screen listing every chosen tab, with what Koora thinks it holds, its row count and anything that needs a decision.
- An **Import all** button that runs the tabs in the right order: people first, then jobs, applications, offers, and everything else.
- Links between tabs suggested from the whole workbook, not only from data already loaded.
- Clear progress per tab. One failed tab does not stop the rest, except those that depend on it.
- The same screen for Airtable tables.

**Done when.** The Koora Sample workbook goes from connected to fully imported on one screen, and the row counts match the fix report. Importing it twice adds no duplicates.

```text
Read docs/feature-list.md, feature F4, and "Numbers to test against" in docs/fix-report.md. First write a plan: the screen, the import order, what happens when one tab fails, and which existing suggestion code you will reuse. Stop and wait for my approval.

After approval, keep the single-tab setup page working for people who prefer it. Add a test that imports the sample tabs twice and checks the row counts. Update CHANGELOG.md and run pnpm run ci.
```

### F5. Ready-made cards for performance, pay and leave

**Why.** Koora’s ready-made numbers cover headcount and hiring. Performance, pay and leave can be imported, but the client then has to build every card.

**What exists now.** Imported tabs become datasets, and custom cards can chart them. Koora has built-in measures only for people, jobs, applications and offers.

**What to build.**

- Koora recognises a performance, compensation or leave dataset from its columns, and the user confirms which column is which.
- A ready-made set of cards for each, offered straight after the import:

| Area | Cards |
| --- | --- |
| Performance | Average rating, rating spread, share of low ratings, average by department and by review period |
| Pay | Average pay by department and level, pay change over time. Owners and Admins only |
| Leave | Days taken by type, days per employee, leave by department and by month |

- A dashboard template that follows an employee from hire to performance, using whichever of these exist.

**Watch for.** Never add up pay in different currencies. Hide averages for very small groups, because they reveal one person’s rating or pay. Agree the smallest group size first; five is a common choice.

**Done when.** The sample workbook shows an average rating of 2.95 from 41 reviews for 2026 H1, 39% rated 1 or 2, and Engineering at 2.64.

```text
Read docs/feature-list.md, feature F5. First write a plan: how each kind of dataset is recognised, which columns each card needs, how pay is kept to Owners and Admins, and the smallest group size you suggest. Stop and wait for my approval.

After approval, build performance first and show me the result before starting pay and leave. Reuse custom cards and presets rather than adding new chart code. Test against the sample workbook figures. Update CHANGELOG.md and run pnpm run ci.
```

### F6. Setup checklist on the dashboard

**Why.** Your target is a first dashboard within 10 minutes of signing up. After the sign-up wizard, people are left to find their own way.

**What exists now.** Koora already records four steps: signed up, source connected, import completed and dashboard viewed.

**What to build.**

- A small checklist on the dashboard for Owners and Admins: connect data, check the columns, see your numbers, invite someone.
- Each step links to the right page and ticks itself off.
- It names a problem when there is one, such as “3 people have no start date”.
- It can be hidden, and disappears once everything is done.
- The time from sign-up to first dashboard, shown in the admin console.

**Done when.** Someone who has never seen Koora reaches a dashboard with their own data without asking for help.

```text
Read docs/feature-list.md, feature F6. First show me the wording of each step and when it ticks itself off, then stop and wait for my approval.

After approval, build on the activation steps already recorded instead of tracking them again. Members and Viewers must not see the checklist. Add tests for each step. Update CHANGELOG.md and run pnpm run ci.
```

### F7. Weekly hiring report

**Why.** Your plan lists weekly hiring reports for several clients as the main job for recruitment agencies. Koora has only monthly and quarterly reports.

**What exists now.** Reports can already be scheduled, approved, emailed and saved as PDF. Agencies can already manage several client workspaces.

**What to build.**

- A weekly report: open roles, new applications, candidates at each stage, offers made and accepted, roles filled, and roles with no active candidates.
- Each figure compared with the week before.
- A choice of the day the week starts.
- The agency’s logo and the client’s name at the top.

**Watch for.** Do not name candidates in the report. Koora leaves candidate names out of imports on purpose.

**Done when.** An agency schedules the report for two clients, and each client receives only its own figures.

```text
Read docs/feature-list.md, feature F7. First show me the report’s sections, how each figure is calculated and what it says when there is no data. Stop and wait for my approval.

After approval, add a weekly period to the existing report code rather than building a separate report. Test the figures against the sample workbook, and test that one client’s data never reaches another. Update CHANGELOG.md and run pnpm run ci.
```

## AI analyst

These seven let Koora do an analyst’s job: notice changes unasked, find the cause, say what comes next and what to do. Koora works out every number; the AI only puts numbers into words and turns questions into settings. Groq allows 100 requests a day on the main model, so rules do the watching and the AI is kept for words and questions. Build them after F3, so findings respect department limits, and A3 after F5, which adds ratings and pay.

### A1. Watch the numbers every night

**Why.** An analyst’s first job is noticing. Today a change shows only if someone opens the right card.

**What exists.** Chart insights already mark the periods worth a second look and draw a forecast, without AI. The worker already runs scheduled jobs and the weekly digest.

**What to build.**

- A nightly job that checks every card on every dashboard for an unusual change against its own history.
- An Alerts list in the app and an optional email, each alert linking to its card and source rows.
- A mute button on each card and a sensitivity setting for the organisation.
- No AI: rules find the changes and write the alert.

**Watch for.** Never alert on a group smaller than the smallest group size, so no one can be identified.

**Done when.** A copy of the sample with three more Engineering leavers in one month raises an Engineering attrition alert the next morning, and the unchanged sample raises none.

```text
Read docs/feature-list.md, feature A1. First show me the rules that decide what counts as unusual, with examples from the sample workbook, and what an alert says. Stop and wait for my approval.

After approval, build it on the existing chart insights and worker jobs, with no AI calls. Test the rules with mocked data, including small groups. Update CHANGELOG.md and run pnpm run ci.
```

### A2. Monday briefing

**Why.** Directors want the three things that matter this week, not twenty cards.

**What exists.** The weekly digest, the explain-a-change tool that names the biggest contributors, and report commentary that uses AI wording only when every number in it matches.

**What to build.**

- Each Monday, a one-page note on the 3–5 biggest changes from A1, each with its cause and a link to its source rows.
- Rules write the draft and the AI may reword it, checked the same way as report commentary.
- Sent by email to whoever gets the digest, and shown on the dashboard.
- At most 2 AI requests per organisation per week. When Groq’s allowance is used up, the rules draft goes out.

**Watch for.** Each reader sees only the findings for the departments F3 allows them.

**Done when.** The sample’s briefing names the departments of its 5 leavers, every number in it matches a card, and a Member limited to Finance sees only Finance.

```text
Read docs/feature-list.md, feature A2. First show me a briefing written from the sample workbook and how each sentence is worked out. Stop and wait for my approval.

After approval, build it on the weekly digest and report commentary. Use mocked AI responses in tests and test that department limits apply. Update CHANGELOG.md and run pnpm run ci.
```

### A3. Investigate a “why” question

**Why.** Finding causes is what an analyst is hired for. Power BI’s key-influencer charts have to be set up by someone who knows the data.

**What exists.** Explain from any point compares a bar with the period before and breaks both down by every category field. Ask already runs metrics and looks up values.

**What to build.**

- In Ask, a question starting with “why” runs an investigation across department, location, manager, length of service, rating and pay band.
- The answer gives the top 3 drivers with their numbers, a small chart, and the steps it took.
- Each step shows as it runs.
- Koora works out every number; the AI picks the fields to check and words the answer, in 3–5 requests.

**Watch for.** Rating and pay band only for roles allowed to see them. Groups below the smallest group size fold into “Other”.

**Done when.** Asking why people left in 2026 H1 on the sample names drivers whose numbers match the source rows, in under 45 seconds.

```text
Read docs/feature-list.md, feature A3. First show me the steps an investigation takes for one sample question and the requests it would send. Stop and wait for my approval.

After approval, build it on explain from any point and Ask. Use mocked AI responses in tests, then one live check. Update CHANGELOG.md and run pnpm run ci.
```

### A4. Forecast and what-if

**Why.** Planning headcount and hiring is the second thing analysts are asked for.

**What exists.** Chart insights draw a forecast from a card’s own values, without AI.

**What to build.**

- A forecast line with a low–high range on any monthly card.
- A what-if panel: hires per month, attrition rate and start date, with headcount recalculated.
- In Ask, “what if we hire 10 in Q2?” fills the panel. The AI only turns the words into settings, in 1 request.

**Watch for.** Show the range, not one number, and say how many months of history it rests on. Under 6 months of history, show no forecast.

**Done when.** From the sample’s headcount of 48, 10 hires and no leavers over Q2 shows 58 at the end of June, and the Ask question gives the same answer.

```text
Read docs/feature-list.md, feature A4. First show me the forecast method, the panel’s settings and the sample’s numbers. Stop and wait for my approval.

After approval, build it on the chart insights forecast. Test the maths without AI and the Ask step with mocked responses. Update CHANGELOG.md and run pnpm run ci.
```

### A5. Write the board report

**Why.** A quarterly people report takes an analyst days to assemble.

**What exists.** Prepared reports with checked commentary and PDF export. F4 sets up a whole workbook in one go.

**What to build.**

- Ask for “the Q1 people report for the board” and Koora picks the cards, writes each section’s commentary and builds a PDF in the organisation’s date format.
- It uses A2’s findings and A3’s drivers where they exist.
- A draft to edit and approve; never sent without approval.

**Done when.** A 2026 H1 report on the sample builds in under a minute, every number matches a card, and the draft can be edited before export.

```text
Read docs/feature-list.md, feature A5. First show me the report’s sections for the sample workbook and how each is chosen. Stop and wait for my approval.

After approval, build it on the prepared reports and report commentary. Use mocked AI responses in tests. Update CHANGELOG.md and run pnpm run ci.
```

### A6. Suggested actions and follow-up

**Why.** A finding is only worth something if someone acts on it, and an analyst checks later whether it worked.

**What exists.** Findings from A1–A3, and the digest’s rule that people are never named.

**What to build.**

- Each finding comes with 1–2 HR steps from a fixed list, such as stay interviews, a workload review or a pay-band check. Rules choose them; the AI words them.
- A “Doing this” button that records the step and the date.
- 60 days later, Koora says whether the number moved.

**Watch for.** Groups only. Never a list of named people at risk of leaving.

**Done when.** Marking a step on an Engineering attrition alert in the sample brings a follow-up note 60 days later, tested with a moved clock, that says whether attrition changed.

```text
Read docs/feature-list.md, feature A6. First show me the list of steps and the rule that matches each to a finding. Stop and wait for my approval.

After approval, build it on A1–A3’s findings. Test that no person is ever named. Update CHANGELOG.md and run pnpm run ci.
```

### A7. Data steward

**Why.** Fixing messy data is where analysts spend most of their time.

**What exists.** The data quality check, and the preview-and-approve step for the agent’s changes.

**What to build.**

- After each import, a list of problems: missing departments, duplicate people, unmapped Manager IDs and dates out of range.
- A proposed fix for each, applied only after approval and undoable.
- A data health score on the setup checklist (F6).

**Done when.** Importing a copy of the sample with 3 duplicate people and 2 blank departments lists all 5 problems, and approving the fixes brings every card back to the clean sample’s numbers.

```text
Read docs/feature-list.md, feature A7. First show me the problems it looks for and the fix proposed for each. Stop and wait for my approval.

After approval, build it on the data quality check and the preview-and-approve step. Test that nothing changes before approval and that undo restores the data. Update CHANGELOG.md and run pnpm run ci.
```

## Before you charge clients

### F8. Dates and times in the organisation’s own format

**What exists now.** Each organisation chooses a date format, time zone and financial year, but Koora mostly ignores them. Dates follow the browser, and many times are in UTC.

**What to build.** The chosen format and time zone everywhere: screens, PDFs, emails and schedules. A sync set for 8:00 should run at 8:00 in Nairobi. Reports can follow the financial year.

**Done when.** An organisation set to DD/MM/YYYY and Nairobi time sees no other format anywhere, and existing schedules still run at the moment they do today.

```text
Read docs/feature-list.md, feature F8, and docs/fix-report.md item K17. First list every place that shows or schedules a time, and how existing schedules will be kept from moving. Stop and wait for my approval.

After approval, use one shared date helper. Do screens first, then PDFs and emails, then schedules, one commit each. Update CHANGELOG.md and run pnpm run ci.
```

### F9. Error alerts and uptime checks

**What exists now.** `/api/health` always answers “ok”, even when Koora cannot reach its import service. A fault like the blocked imports raises no alarm.

**What to build.** A health check that tests the database and the import queue, an outside monitor that emails you when it fails, and error tracking for the web app and the worker with no personal data in it.

**Done when.** Stopping the import queue in a test environment sends you an alert within five minutes.

```text
Read docs/feature-list.md, feature F9, and F1.2 in docs/prd-next-phases.md. First list what I need to set up myself, such as accounts and keys, and what will be removed from error reports. Stop and wait for my approval.

After approval, build the health check first. It must answer within a few seconds and never show connection details. Update CHANGELOG.md and docs/deployment.md, then run pnpm run ci.
```

### F10. 30-day trial, with accounts activated by hand

**Why.** Koora can take on clients before there is a business name, bank account or paybill. You decide who gets access, and no payment details are collected.

**What exists now.** The super admin console lists every organisation, with internal notes and a log of staff actions. Every organisation shows as Pilot, there is no trial, and the Billing tab in Settings is a placeholder.

**What to build.**

- A 30-day trial that starts when an organisation finishes signing up.
- An account status for each organisation: Trial, Active or Paused, with an end date.
- On the organisation’s page in the console, super admins can **Activate** until a chosen date or with no end date, **Extend trial**, **Pause** and **Reactivate**. Each needs a short reason, which goes in the staff log.
- Console filters for status, and a list of trials ending in the next 7 days.
- In the app, the days left are shown to Owners and Admins, with a **Request activation** button that opens a help message to you.
- Emails to the Owner 7 days and 1 day before the trial ends, and to you when someone requests activation.
- The Billing tab becomes **Plan**. It shows the status and end date, with no prices or payment details.

**Rules to agree before building.**

| Situation | Suggested rule |
| --- | --- |
| Someone new signs up | The trial starts at once, with full access and no approval from you |
| A trial or activation ends | The organisation becomes Paused. People can still sign in and view, but nothing can be changed or imported |
| While Paused | Scheduled syncs, reports, digests and AI stop. Share links stop working |
| Data while Paused | Kept. Nothing is ever deleted because a trial ended |
| Reactivated | Everything works again straight away, and schedules carry on from the next run |
| An agency’s client workspaces | They follow the agency’s status |
| Someone starts a second organisation | No second free trial. You activate it by hand |
| Organisations that exist today | Set to Active, so no pilot loses access on launch day |

**Watch for.** The console already has an “Activation” page, which tracks setup progress. Use “Account status” for this feature, so the two are never confused. Pausing must also be checked on the server and in background jobs, not only by hiding buttons.

**Done when.** A new organisation gets exactly 30 days, is warned twice, then becomes view-only. You reactivate it from the console, and it works again with all its data.

```text
Read docs/feature-list.md, feature F10. The trial is 30 days, which replaces the 14 days in F4.1 of docs/prd-next-phases.md. Do not add payments, prices or a payment provider.

First write a plan: the migration, how existing organisations are set to Active, the one place the status is checked, and a list of every route, background job and email that must behave differently when an organisation is Paused. Stop and wait for my approval.

After approval, build the status and console controls first, then the trial and reminders, then what Paused blocks. Only super admins may change a status, and every change goes in the staff log. Test the day a trial ends in the organisation's own time zone. Update F4.1 in docs/prd-next-phases.md, CHANGELOG.md and docs/deployment.md, then run pnpm run ci.
```

## Leave for later

These would take effort away from the HR team you are trying to win.

- **Billing by card and M-Pesa.** Come back to it once there is a registered business name and a bank account. Prices and the payment provider can wait until then.
- **Koora’s own Lever and Workday connectors.** F12 reaches Workday through the outside service. Build your own when a paying client needs more.
- **Maps, organisation charts and a chart store.** F11 covers what HR teams use most. An organisation chart also needs manager data, which Koora does not show yet.
- **Datasets over 50,000 rows and hourly refreshes.** Your first clients are unlikely to need either.
- **A self-hosted AI model.** Your plan already puts this last.
