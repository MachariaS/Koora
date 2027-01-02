# Changelog

All notable changes to Koora are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added
- Alerts (A1). Every night, at five in the morning where the organisation is, Koora compares the latest
  months on every card of every dashboard with the 12 months before, and lists the ones that stand out:
  “3 people left Engineering in December 2026”. Each alert shows the year before it, says how unusual it
  is and what was counted, and links to the cards that show it, opened on that month and department.
  Owners and Admins can list the records behind it. No AI is used, so the same data always gives the
  same alerts.
- A bell in the header counts the alerts that are new to you. Everyone chooses for themselves whether
  new ones are emailed, and can mute what a card shows, from the card or from an alert. Owners and
  Admins choose for everyone how unusual a month must be: fewer, balanced or more. “Check now” looks
  again at once, and the page names the cards that cannot be checked, with the reason.
- No alert is about a group of fewer than 5 people, and none names anyone. Alerts on fields that are
  closed to Members, such as pay, are for Owners and Admins only.
- A weekly hiring report (F7): open roles, new applications, candidates at each stage, offers made and
  accepted, roles filled, and the open roles without an active candidate, each next to the week before.
  It is read, scheduled, approved, emailed and saved as a PDF like the other reports. Each organisation
  chooses the day its weeks start, on the report or in Settings under Preferences. Job titles are in it;
  candidates never are. Koora now keeps a count of open roles and candidates whenever they change, so
  those can be compared from a week after this release; until then the report says so.
- Reports of a client carry the managing agency's logo and name, on the page, in the email and in the
  PDF (F7). A PDF can hold a PNG or JPG logo; with any other kind it shows the name alone. The email
  asking for a review names the client, and a link to another client's report offers to switch to it.
- A setup checklist on the dashboard for Owners and Admins (F6): connect your data, check the columns,
  see your numbers, invite someone. Each step links to the right page and ticks itself off, also while
  the dashboard is open. It names what is wrong: an import that failed, rows that did not come in, or
  “3 people have no start date”, with the same counts as the Data quality page. Each person can hide it
  for an organisation, undo that, or bring it back from the Help page. It goes once every step is done.
- The admin console shows each organisation's time from sign-up to its first dashboard, and how many
  got there within 10 minutes. Organisations that signed up before dashboard views were recorded are
  left out, so they no longer stretch the median.
- Ready-made dashboards for performance reviews, pay and leave (F5). Koora recognises each kind of
  dataset from its columns. After an import, or from Data Sources, an Owner or Admin checks which column
  is which and Koora makes the dashboard: average rating, its spread and the share of low ratings;
  average pay by department and level, and how pay changed; days of leave by type, department and month.
  Cards that need a column or link that is missing are left out and named. The people are matched with
  the employee list on the way. “From hire to performance” is a new dashboard template that follows
  people from applying to how they are rated, using whatever has been imported.
- Ratings and pay are protected everywhere, for the AI too. Averages are hidden for groups of under 5
  people, and so is a second group when it would give a hidden one away. Different currencies are never
  added up or averaged together. Pay columns are closed to Members from the moment they are imported.
  A card says which review period it shows and how many people it covers.
- Set up a whole workbook in one go (F4). Choosing two or more tabs of a spreadsheet, or tables of an
  Airtable base, opens one review screen: what Koora thinks each holds, its rows, and anything that
  needs a decision. Import all brings in people, then jobs, applications and offers, then everything
  else, with progress for each. A failed tab holds back only the tabs that need it, and can be tried
  again. Links are suggested by comparing the tabs with each other, before any of them is in Koora.
  Importing everything again updates rows and adds none. Each tab keeps its own setup page.
- Four more ways to draw a custom card (F11, step 1). A heatmap shades a grid of two breakdowns, such
  as departments by month, for any measure. A funnel runs stages largest first with the drop between
  each. A treemap sizes a box for each group and names up to twelve before adding the rest up as
  “Other”. A gauge shows a single number against its target. Each appears in the chart menu only when
  the card's data suits it, and Ask Koora can choose them.
- Three charts of how headcount moves (F11, step 2). Headcount Bridge is a waterfall from the
  headcount before the period to the headcount at its end, one step per month of hires minus leavers;
  every month adds up exactly. Hires and Attrition Rate shows monthly hires as columns above the monthly
  attrition rate as a line, each on its own scale over the same months. Retention by Hire Date follows
  the hires of each of the last 8 quarters, or 5 years when quarters are small, and shows the share
  still employed at the end of each period since; groups of fewer than 5 hires are not shown.
- Three charts of how single values are spread (F11, step 3), for the average of any number field. A
  histogram counts records in each range, a box plot compares the middle and range of each group, and a
  scatter sets two numbers of the same dataset against each other. The server works them out and sends
  no names or records: groups under 5 are hidden or joined, box plots leave out the lowest and highest
  tenth, and only Owners and Admins can see them for pay. Length of service and Days to fill are new
  built-in fields to use with them.
- Data Sources opens with a search for your HR system (F12, first part). A system Koora connects to opens
  its connector; any other can be requested from Koora Support in two clicks, with a spreadsheet or the
  push API offered meanwhile. Behind it, a system can now be added as a ready-made template: the
  address, sign-in, paging and columns, with only the named columns ever kept. The SeamlessHR template
  is written from its documentation and stays on Request until it has been tried with test keys.
- Mistral can be the AI provider (`AI_PROVIDER=mistral`). Its free plan takes prompts the size of
  Ask Koora's agent. When Mistral is busy, down or slow, calls go to Groq instead. The Ollama option,
  which only suited a model on the same machine, is removed.
- Jobs, applications and offers can be imported from a sheet, a file or Airtable (K3). Koora suggests
  the type and which column holds each field from the headers, whatever they are called, and every
  choice can be changed. Each row is matched by its own ID, so importing the same sheet again updates
  rows instead of adding them, and rows gone from the sheet are removed only after a run in which
  every row went in. Candidate names are not imported; other columns are kept as custom fields.
- Greenhouse now brings in offers, and applications for closed jobs too, so time to fill and offer
  acceptance work for Greenhouse customers.
- Open roles show how many positions they hire for, on the dashboard and in reports.

### Fixed
- The pages in the header are no longer cut off on a small laptop or a tablet held sideways. Below
  1120 px, instead of 900 px, they move into the menu, and a long organisation name makes room for them.
- Opening a colleague's dashboard from a link shows its name instead of “My Dashboard”, and is no longer
  saved and recorded as a change to it.
- An average or rate with no records behind it shows “—” and “No data in this period” instead of 0, and
  is no longer compared with another period as if it were 0. Ask Koora is told the same.
- Charts of a sum by day, week, month or year include the periods with nothing in them.
- Koora on a phone is finished (F2): dashboards are for viewing only below 640 px, the imports page and
  long emails in Settings no longer scroll the page sideways, and the chosen settings tab is always in
  view. Cards' positions are saved only while someone is editing, so a phone can never change them.
- Numbers in pale heatmap and retention cells are readable, and right-clicking a treemap box opens the
  Explain menu.
- Koora works on a phone (K11). Below 900 px the header has a menu button that holds the pages, the
  organisation switcher and Sign out. Below 640 px dashboard cards stack, one per row with number
  cards in pairs; the saved desktop layout is never changed by it. Side panels fit the screen.
- "Where this number comes from", Ask Koora and History open over the whole page; the source panel
  was squashed inside its card (K8).
- A custom start date after the end date can't be applied, and a link with reversed dates is read
  in order (K9).
- Dates and times follow the organisation's date order and time zone everywhere, instead of a mix of
  the browser's settings and UTC (K17).
- Smaller fixes (K13–K16, K18–K20): Escape closes the department filter; the headcount trend card
  names its real number of months; long department names fit the chart; the settings tabs use the
  full width; the Add widget panel is a labelled dialog; a new card scrolls into view and glows for
  a moment; an unknown address shows a page with a way back to the dashboard.
- The Ask Koora agent could not run on Groq's free plan (K4): every request sent 33,700 characters of
  instructions and tool definitions, more than the plan allows in a minute. A request now gets only
  the tools its words call for, deep argument shapes go as one-line outlines, and guidance travels
  with its tool, so the leavers chart request sends 7,700 characters. Fixed text comes first so the
  provider can cache it. A run stops itself after 50 seconds with what it has and says so, waits once
  for a short rate limit, and otherwise says how many seconds (or hours, once the day's allowance is
  used) to wait. Build a metric, data quality questions and calculated-field suggestions give the
  same wait.
- Ask Koora gave wrong answers (K5). It answered from seven numbers for the last 90 days written into
  its prompt, so it read a 90-day attrition rate as yearly and said about 1 person left in 12 months
  instead of 5. It now works each number out from the data, uses the dashboard's dates and filters
  unless the question names its own period, and says which period every number covers. "Show it as
  a chart" adds the card again, and when the AI is busy it says how many seconds to wait.
- Build a metric failed for most requests (K6). Blank fields the AI sent as null are now ignored,
  it is asked for a JSON reply with more room to write it, and when an answer can't be used it is
  told why and tries once more. If it still can't, people see "Koora couldn't build that. Try
  describing it another way." and the detail goes to the logs. "Percentage of active employees who
  are contractors" now gives the right share instead of a plain count.
- Time to fill and offer acceptance showed 0 when there was nothing to measure (K7). They now show
  "—" with "No roles filled in this period" or "No offers in this period"; a true 0% still shows as
  0%. An empty hiring funnel says so and links to Data Sources.
- Imports and **Sync now** could hang for ever when Koora could not reach its import service (K1).
  They now stop within about 8 seconds with "Koora could not reach its import service, so nothing
  was started", and check the service before saving anything, so a retry no longer meets an empty
  dataset from the try before.
- IDs such as `APP-0001` were read as a currency amount and imported as -1 (K2). Three capital
  letters count as a currency code only before a space, digit or decimal point, so "KES 1,500"
  still reads as 1500, and the AI can no longer turn a text column into a number.
- A source whose import failed on every row still said Active, with a new sync time (K10). It now
  shows the error and keeps the time of its last good sync. When only some rows fail it stays
  active and says how many rows could not be imported.
- After the session expired, the data sources page showed no sources instead of an error (K12).
  API calls without a session now answer 401; the page renews the session, tries once more, and
  then says "Couldn't load your sources." with a **Try again** button.
- A failed import was a dead end. Its page now links back to all imports, and **Start again** reads the
  columns afresh and returns to choosing how to import them, for uploads, tabs and Airtable tables.
- A Google Sheets tab chosen as other data could open its import page set to people, and then fail on
  every row. The choice now stands, an ID column alone no longer suggests people, and a people
  mapping without a name column is refused with an explanation.
- A connector sync that read nothing because of an error was shown as successful. It now retries
  and reports the error. Syncing a dataset source from the admin console works too.
- Airtable linked records are read as names instead of record IDs, and empty columns are kept.
- AI features failed with "The agent could not finish" because Groq withdrew the Llama models Koora
  used. They now use GPT-OSS, and `GROQ_MODEL` and `GROQ_FAST_MODEL` change the models without a
  release. A request too large for the AI plan now says so.

### Security
- The admin console now has its own authenticator check (O4): staff scan a QR code on their first
  visit and enter a six-digit code for each sign-in session after that. It comes with single-use
  backup codes and a lockout after five wrong codes, and no longer depends on Clerk's two-step
  verification. `reset-two-factor` resets a lost authenticator.
- Signed-in pages now carry `noindex, nofollow`, so a leaked link never lands in search results.
- Membership of an organisation now comes from its own table (F4.2). Being an organisation's
  managing agency gives no access to its data; copying a dashboard needs Owner or Admin in every
  organisation it is copied to.
- Share links store only a hash of their token; shared widget queries are built on the server
  from the saved layout with Member access, so a link cannot query anything the dashboard does
  not show (F4.3).
- Deleting a data source now deletes its uploaded files from storage too (F3.9).
- Every change to connectors, imports, data source settings, shared dimensions, metrics and the
  digest now needs an Owner or Admin (F3.6).
- Confirming an import's column mappings now only changes mappings of that import's own source.
- Connector credentials (Google OAuth tokens, Greenhouse and Airtable API keys) are encrypted at
  rest with AES-256-GCM, bound to the organisation, with versioned keys for rotation
  (`CREDENTIALS_KEYS`). `apps/worker/src/scripts/encrypt-credentials.ts` seals existing rows and
  re-seals after a rotation (F1.3).
- `GET /api/data-sources` no longer sends stored credentials to the browser.
- AI privacy layer (F1.5): column mapping, Ask Koora and card insights replace names, emails,
  phone numbers and record IDs with tokens (`[PERSON_1]`, `[EMAIL_1]`…) before a prompt is sent,
  and restore them in the reply, including token by token in Ask Koora's stream.
- Prompts carrying customer data no longer fall back to the Gemini free tier;
  `GEMINI_ALLOW_CUSTOMER_DATA=true` re-enables it for a paid plan. `AI_LOG_PROMPTS=true` logs each
  prompt as sent, after redaction.
- Privacy policy: Gemini row and AI section updated to describe the redaction.

### Added
- **Push API as a source.** Set up an address and a key, then your own systems, or tools such as
  Zapier and Make, send rows to Koora as JSON. After the first push, map its columns as a dataset
  or people; every later push replaces the rows and is imported as mapped. The key is shown once
  and only a fingerprint of it is kept; a new key can be made at any time, and the old one stops
  working at once.
- **Any REST API as a source.** Connect an API that answers with JSON, with an API key, bearer token
  or user name and password, say where the rows are, and how it pages. Koora checks the settings by
  reading the first page, then the rows become a dataset or people, synced on a schedule. Requests go
  only to public https addresses, and the sign-in is never sent to another site.
- Several Airtable tables (F3.2): connect a base once, then choose which of its tables to read and
  whether each holds people or other data. Choose more later without the token.
- Several Google Sheets (F3.2): paste up to 10 spreadsheet links and connect them with one Google
  sign-in, then choose which tabs of each to read. Each tab becomes its own data source, read as
  people or as other data such as visits or costs. Other data fills a dataset, and each sync
  replaces that tab's rows; an empty sheet or a missing column keeps the rows you have and says why.
  "Choose tabs" adds more tabs later. Renaming or moving a tab does not break its source.
- Help with your data (D3.4). Importing a dataset now proposes clean-up, such as reading "N/A" as
  empty and "KES 1,200" as a number, merging spellings and leaving out Total rows, and suggests
  links to data you already have. You choose what to keep, and the import says what it did.
  "What else should I track?" in Ask Koora suggests metrics your data can answer. Owners and
  Admins can ask the Data quality page questions such as "Which records are missing hire dates?";
  the AI sees field names, never the records.
- Ask to build or change a card (D3.1): describe a card, such as "exits by department and location for
  the last 12 months as a stacked bar", and it opens with its settings beside a live preview, so you can
  check what Koora chose and adjust it before applying. Say "make it monthly" or "only full-time staff"
  to change it. Point at any card and choose Ask Koora to change that one. A follow-up carries on from
  the changes still in the preview, and the preview lists what each card shows and what it showed before.
- Insights on the chart (D3.3): custom cards that group by period mark unusual values, changes of
  level, and new highs and lows, with a one-line note on hover. Months that are not over yet are
  never judged. Turn the marks off under Appearance.
- Forecast (D3.3): show the next 1, 3, 6 or 12 periods as a dashed line with a likely range, on
  column, line and area charts. Short histories say how many periods are still needed.
- Targets (D2.6): give a number card or a custom card a target, such as 30 days to fill. Charts draw
  it as a dashed line, and the card says whether it is on target, or how many groups are. Ask Koora
  can set one too.
- Explain from any point (D3.2): right-click a bar or point on a custom card (or click a month) to
  see how it changed from the period before and which groups moved it most. Koora works out the
  numbers and shows them next to the AI's summary; they still appear when the AI is unavailable.
- Calculated fields (D1.5): write a formula, or describe it and Koora drafts it, then test it on sample
  records before saving. Use the field in cards like any other.
- Links between datasets (D1.4): match a field in one dataset with a field in another, see how many
  records match before saving, and use fields from both on one card. Settings suggests likely links
  and draws how datasets join.
- Field panel in the card builder: the dataset's fields on one side, boxes for the value, the two
  breakdowns, filters and the period on the other. Drag a field to a box or click to add it; boxes
  that cannot take it say why.
- Break a custom card down by two fields at once, such as hires by month and department, and group
  any date by day, week, month, quarter or year.
- Stacked, stacked to 100%, side by side, stacked area and multi-line charts, and a pivot table with
  a total for every row and column. Koora recommends a chart for the chosen fields.
- Click a colour in the legend or a pivot heading to filter the dashboard by it.
- Ask Koora and Explain this understand the second breakdown.
- Scheduled reports: Koora can prepare the monthly report or the quarterly board pack on a chosen
  day, time and time zone, and email it as a PDF. An Owner or Admin reviews the draft first: they
  can edit its commentary, leave out sections and change who gets it, and nothing goes out until
  they approve it. A schedule can also send without review, with plain wording and no AI text.
- Prepare to send on any report, and an archive of sent reports with the figures as they were.
  Figures in a prepared report do not change when the data does.
- AI may word the commentary of a draft. Its text is used only when every number in it is in the
  report; it is given totals, never people.
- Reports can go to addresses outside the organisation. Those are marked, and get the PDF only.
- Data quality: an Owner or Admin can say what a value Koora does not know means, for example that
  "Zero hours" is part-time. It applies at once to everyone with that value and to every later sync
  and import, from any source, and can be removed again.
- The Manager column of spreadsheets, Airtable and uploaded files now links people to their manager,
  by ID, email or full name. A manager Koora cannot find is shown on Data quality.
- Reports tab: a monthly workforce report and a quarterly board pack, for any recent month or
  quarter. Each shows its figures against the period before, the trend, every department, the mix
  by location and employment type, and how each number is worked out. Export PDF opens a printable
  copy and is logged in the audit trail. Everyone in the organisation can read them.
- Click a bar, column or slice to filter the whole dashboard by it, and click it again to clear.
  Hold Ctrl or Cmd to choose several. The keyboard works too.
- Filter a dashboard by any field, custom fields included, with Add filter. Sensitive fields are
  never offered, and restricted ones only to Owners and Admins; shared links leave those out and
  the share dialog says so.
- Switch a custom card between bars, columns, line, area, donut, a share-of-100% bar and a number
  from the card itself. Charts that would mislead for the data, such as a donut of averages, are
  not offered. Members' switches are theirs alone; editors' are saved.
- Chart settings for custom cards (D2.1, first part): the card builder has an Appearance section to
  choose number, bars, columns or a line (for breakdowns by period), the order, how many groups or
  periods to show, the colour, and whether the total and the values appear. Ask Koora changes the
  same settings, and shared and printed dashboards follow them. Values now carry their unit, and a
  card says how many groups it leaves out.
- BambooHR connector (F4.4): connect with your subdomain and an API key to bring in employees,
  departments, locations, managers and job history, on demand or on a schedule. Koora asks only
  for a fixed list of work fields; pay, identity numbers, date of birth, gender, ethnicity and
  health are never requested.
- Help and support inbox (O7): a Help button on every page sends Koora Support a question with
  an optional screenshot and the page it came from. Replies are emailed and shown under Help,
  where the conversation continues. The console has a support inbox grouped by organisation,
  with open, waiting and closed threads, internal notes, saved replies, and the organisation's
  support access shown next to each thread with a one-click request.
- Support access (O6): under Settings → Security, Owners and Admins let Koora Support in for
  24 hours, 7 days or 30 days, View only or Set up, and can end it at once. A banner tells
  everyone while Support has access, and every look is in the organisation's audit log. Staff
  can ask for access from the console; without a grant the console cannot open employees,
  dashboards or files.
- Console audit trail (O8): every staff action in the admin console is logged with who, what,
  when and which organisation, and opening an organisation asks for a reason first. A console
  log page filters it by person, action and organisation.
- Admin console (O5) at `/admin`, or on its own host with `ADMIN_HOST`: organisations with
  search, filters and a detail page, users with invite resend and sign-out everywhere, the
  activation funnel with stuck organisations, system health, announcement banners and feature
  flags per organisation. Without a support grant it shows metadata and counts only.
- Organisation settings in tabs (O2): Profile, Contacts, Preferences, Members, Data sources,
  Agent, Billing, Security and Danger zone. Owners and Admins edit the organisation's details,
  with undo; Members and Viewers see the profile read-only.
- Sign-up wizard (O1). New organisations name themselves and add their contacts, settings,
  systems and goals in five steps (only the name is required), can fill in the name, logo and
  industry from their website, start with a dashboard that matches their goals, and invite
  their team. People who arrive by invite skip it.
- Platform roles for Koora staff (O4): Support and Super admin, separate from organisation
  roles, set only by a seed script or a super admin, and always needing two-step verification.
  The activation page now uses them instead of an email list.
- Roles, invites and ownership (O3). A new Viewer role sees every dashboard but cannot build or
  change them, use Ask Koora or run the agent. The Owner role now moves only by transfer: the Owner
  offers it to an Admin under Settings → Team, the Admin accepts within 7 days, and the old Owner
  becomes an Admin. Invites can be resent for a fresh 7 days. Pending Owner invites become Admin
  invites.
- Audit log (F4.5). Owners and Admins see who viewed, exported, changed or deleted what under
  Settings → Audit log, including changes the agent made on its own, filtered by kind and date.
  Covers dashboards, share links and their opens, PDF exports, agent changes and tasks, data
  sources, imports, data fixes, dimensions, metrics, the team and organisation settings. Entries
  hold names and counts, never employee records, and are deleted after 12 months by a daily
  worker job.
- Search setup: `robots.txt`, `sitemap.xml` (home, privacy, terms), canonical links, a share
  preview image and Open Graph/Twitter tags. Signed-in pages, sign-in and share links are marked
  `noindex` and disallowed in `robots.txt`.
- Agency workspaces (F4.2). One login can belong to several organisations, each with its own
  role, and switch between them from the organisation menu at the top. Someone already using
  Koora can be invited to another organisation and joins from that menu. Owners and Admins can
  start a client organisation managed by theirs, copy a dashboard to client organisations they
  manage (with undo), and set a logo for the weekly report, which then says "Prepared by" the
  agency. Deleting an organisation keeps members who belong to another one and moves them there.
- Export and share (F4.3). **Export PDF** on a dashboard opens a print-ready page to save as a
  PDF. Owners and Admins can share a dashboard as a read-only link that expires after 1, 7, 30 or
  90 days, with an optional password; links can be turned off and back on, and lock after ten
  wrong passwords. Shared views never show restricted fields or the recent hires table.
- File and account deletion (F3.9). Uploaded files are deleted 30 days after they were last
  imported (editing the mapping keeps a file another 30 days), and uploads that were never
  imported after a day; an upload whose file is gone shows "File expired". The Owner can delete
  the organisation in Settings, after typing its name, which deletes every file, record and
  member account in Koora.
- Large uploads (F3.8). CSV files up to 50 MB and Excel files up to 10 MB go from the browser
  straight to storage with a short-lived signed URL, with upload progress, instead of through the
  app's 4 MB limit.
- Edit a mapping after import (F3.5). "Edit mapping" on the data sources page changes the column
  mapping of an upload, Google Sheet or Airtable source and reads its data again, updating the
  people already imported in place. Undo puts the previous mapping back.
- Team invites and roles (F3.6). Owners and Admins invite people by email from Settings → Team
  as Owner, Admin or Member, change roles and remove people, each with undo. Invitees join when
  they first sign in with that email address. Members use dashboards, Ask Koora and the agent but
  cannot change data sources, imports, shared dimensions, metrics or the digest.
- Restricted fields (F3.6). Offer salary is visible only to Owners and Admins, and they can
  restrict any custom field or dataset column too. Members cannot build or read a card that uses
  one, and the AI never sees them.
- Shared dimensions (F3.3). Say which column of each dataset is the department, location, month,
  employee ID or manager, and break cards down by it across datasets, for example visits per
  clinician by location. Imports suggest these from column names; Settings → Shared dimensions
  links other fields and adds aliases such as "Kiambu Rd" = "Kiambu Road". Values also match
  ignoring case and punctuation.
- Custom datasets (F3.2). Upload data that isn't about people, such as clinic visits by month,
  sales or payroll totals, and Koora suggests importing it as a dataset with a name, column types
  and a time column. Change anything before importing, or add the rows to a dataset you already
  have. Each dataset's columns appear in custom cards and Ask Koora; a breakdown by its time column
  is drawn as a chart over time. Health, religion and biometric columns are never imported or
  sent to the AI.
- Ratios and distinct counts in custom metrics (F3.4). Divide one number by another, within one
  dataset or across two (for example applications per open role), optionally as a percentage, and
  count how many different values a field has. Rates over a period work too: the new Attrition
  Rate (Last 12 Months) preset divides leavers in the last year by today's active headcount. Every
  metric's source panel explains both parts in plain English.
- Custom fields (F3.1). Columns that don't match a built-in field are kept as custom fields
  instead of being dropped, with a name and type you can change on the mapping screen. Use them in
  custom cards and Ask Koora as filters, breakdowns and numbers to sum or average. Columns that
  look like health, religion or biometric data are never imported.
- Data quality panel (F2.8). A new Data Quality page lists people with no start date, possible
  duplicates, unmapped columns and values, rows that failed to import and sources that stopped
  syncing. Each says what it does to your numbers and how to fix it: set a missing start date in
  place (with undo), or follow the link to the import, mapping or source.
- Weekly digest (F2.6). Choose a day, an hour and recipients from your organisation in Settings →
  Weekly digest, or ask the agent and approve its proposal (undo turns it back). Each digest has
  headcount against last week and the five metrics that moved most, from built-in metrics,
  approved metrics and your dashboards' custom cards, each with a short explanation of where the
  change came from and a link to its chart. It names no one. Sent by email once a provider is
  configured. It replaces the weekly anomaly scan, which only wrote to the log.
- Scheduled syncs (F2.7). Set a Greenhouse, Google Sheets or Airtable source to sync every day or
  every week at a chosen hour from the data sources page. Each source shows when it syncs next
  and, if the last sync failed, why and how many times in a row. Owners and admins get one email
  when a source starts failing, once an email provider is configured.
- Agent-proposed metrics (F2.5). Ask the agent to track something as a metric and it drafts the
  formula, description and fields used. The query engine checks it, and it joins your
  organisation's metric registry only when you approve it in the change preview. Undo archives it
  again. Approved metrics are listed in Settings with how they are worked out, and can be
  archived or restored; the agent can reuse them on any dashboard.
- Explain and improve (F2.4). Ask the agent "Why did headcount change?" and it compares the last
  30, 90 or 365 days with the period before, breaks the change down by department, location and
  month, names the biggest contributors, and offers to pin the chart. Headcount changes are
  explained as people who joined minus people who left. "Improve this dashboard" checks for
  duplicate widgets, breakdowns a built-in chart draws better, periods without a prior-period
  comparison, and empty or broken widgets, then proposes the fixes for review.
- Metric source drawer (F2.9). Clicking a KPI card, or **Source** on a custom card, shows how the
  number is calculated: the formula in plain words, filters, period, the datasets with row counts,
  the data sources behind them with status and last sync time, rows added by hand, and caveats
  such as a department filter the metric ignores. Served by `GET /api/analytics/source`, scoped to
  the caller's organisation. Custom configs are checked by the same `validateMetricConfig` the
  query engine uses.
- Agent autonomy levels (F2.3). **Settings** lets each person pick Suggest, Ask first (the
  default), Auto with undo or Scheduled; owners and admins set the organisation default and the
  maximum anyone may choose. At Suggest the agent's changes are shown as a suggestion with no apply
  button, and the apply route refuses them. At Auto with undo, new and changed widgets are applied
  at once with undo; removed widgets, new metrics and anything sent outside Koora always wait for
  review. At Scheduled, people add prompts the agent runs daily or weekly on a dashboard (hourly
  `agent-tasks` worker job); their proposals appear in the dashboard's History with a **Review**
  button. Lowering the level pauses scheduled tasks. Migration `20261213120000_autonomy`. Routes:
  `GET`/`PATCH /api/settings/autonomy`, `GET`/`POST /api/agent/tasks`,
  `PATCH`/`DELETE /api/agent/tasks/[id]`.
- Agent previews and undo (F2.2). Each agent request is stored as a `DashboardVersion` with the
  prompt, the agent as author and every change with the widget before and after. The dashboard
  previews the changes in place (New, Changed and Removed badges) with a bar to apply all, apply
  the ticked ones, or reject. **History** lists applied changes with one-click **Undo**, which
  reverses only those changes against the dashboard as it is now, so it works after a reload and
  keeps later edits. A request that names a new dashboard creates it on apply. Ask Koora gains an
  **Agent** mode that shows each step as the agent works. Routes: `POST /api/agent`,
  `GET /api/agent/versions`, `POST /api/agent/versions/:id/{apply,reject,undo}`, all checked
  against the caller's organisation.
- Dashboard agent tool layer (F2.1). `runToolLoop` in `packages/ai` drives tool calls with a
  12-step limit and a token budget; on the last step the model must answer. New package
  `@koora/agent` holds the tools (`list_datasets`, `describe_fields`, `list_metrics`,
  `run_metric`, `get_dashboard`, `create_dashboard`, `add_widget`, `update_widget`,
  `remove_widget`, `reorder_widgets`, `propose_metric`, `schedule_report`), each validating its
  arguments with Zod and calling the existing metric engine, never SQL. Tool results are
  redacted before the model sees them and arguments restored after. The agent edits a working
  copy of the layout and returns the changes as reviewable items (added, changed, removed,
  proposed metric, scheduled report). `POST /api/agent` streams each tool step and the result.
  The widget registry and the redactor moved into the package; the old paths re-export them.
- Terms of service at `/terms`, linked from the landing page and the privacy policy (F1.8).
- Activation tracking (F1.7): each organisation's first sign-up, connected source, completed
  import (file or connector sync, with at least one row) and view of a dashboard with data are
  recorded once in `ActivationEvent`. The migration backfills the first three from existing
  data. `/admin/activation` shows the funnel, drop-off between steps and the median time to
  first dashboard, for emails listed in `PLATFORM_ADMIN_EMAILS`.
- CI pipeline (`.github/workflows/ci.yml`): on every push and pull request to `staging`,
  `production` and `main`, installs with the frozen lockfile, generates the Prisma client, then
  runs type check, lint and tests across the workspace (`pnpm run ci`).
- Tests for `packages/ai` (20, including a check that prompts built from seed data log no seed
  names, emails or IDs) and a column-mapper test that sample values reach the model as tokens.
  Seed person names moved to `packages/db/prisma/seedPeople.ts`.
- `typecheck` scripts in every package and `test` scripts (Vitest) in `apps/web` and `apps/worker`;
  the two existing test suites now actually run.
- Test coverage for the core paths (F1.6), run against a real Postgres (a service container in CI,
  `TEST_DATABASE_URL` locally):
  - Imports: `parseImport` (columns, samples, string then AI mapping, confirmed mappings kept,
    CSV and XLSX) and `processImport` (create, update by employee ID on re-import, enum and date
    normalisation including Excel serial dates, error rows, all-rows-failed).
  - `connectorSync` outcomes, `suggestCanonical` and `resolveConnector`.
  - Greenhouse, Airtable and Google Sheets connectors with mocked APIs: pagination, re-sync
    updates, token refresh stored encrypted, error paths.
  - Every field and aggregation in the metric registry, every group-by, filter operator, date
    window, comparison and custom-card preset, the analytics functions and anomaly detection,
    against a fixture organisation with known counts.
  - Line coverage: worker import/sync paths 100%, connectors 98%, analytics 99%. Coverage is
    enforced at 70% when a test database is present.
- `@koora/db/src/testing` helpers for database tests (test organisation setup and cleanup).
- Production auth groundwork (F1.4):
  - `scripts/set-secret.sh` sets a secret on Vercel and/or the Heroku worker from hidden input.
  - `apps/worker/src/scripts/move-users-to-clerk-production.ts` moves users to the Clerk
    production instance by email, keeping their organisation and data; dry run by flag, safe to
    rerun.
  - deployment.md: Clerk production cutover steps and a rotation table for every secret.
- ESLint 9 flat config for `apps/web` (`next/core-web-vitals` + `next/typescript`), replacing the
  unconfigured `next lint`.
- PRD for the next build phases (`docs/prd-next-phases.md`) and the Koorahr overview
  (`docs/koorahr-overview.md`).
- Public privacy policy at `/privacy`.
- Rename, download and delete data sources; home link in the app shell.
- Production deployment: Vercel (web, `dub1`), Heroku (worker, Postgres, Redis, EU), Cloudflare R2
  (import files). See `docs/deployment.md`.
- Roadmap (`docs/roadmap.md`) and Koora brand assets.

### Changed
- A card with a ready-made metric and no title of its own goes by the metric's name, such as “Headcount
  by Level”, in Ask Koora's messages and change previews too. Before, those said “Custom Metric Card”.
- Reports follow the organisation's time zone (F7): a new week, month or quarter starts when it starts
  there, and a report says what day it is there. Before, they followed the server's clock.
- Connecting Greenhouse or BambooHR starts bringing the data in at once (F6). Before, nothing came in
  until someone found “Sync now”. After connecting, or checking the columns of a spreadsheet tab, Data
  Sources says that the data is being read and links to the dashboard.
- “Viewed a dashboard with data” is recorded when a card on the dashboard reads something the
  organisation has (F6). Before, it needed departments, so an agency that brings in only jobs and
  applications never reached it, and a page without cards did.
- The ready-made Active headcount and Attrition metrics for custom cards now match the built-in
  cards: headcount includes people on leave, and attrition divides by average headcount. Saved
  cards that use them may show different numbers.
- Dashboard filters now reach every card (D0.1, D0.2). Custom cards follow the dashboard's dates and
  departments: the dates replace the card's own period, and uploaded datasets are filtered through
  their linked Department field, aliases included. "Ignore dashboard filters" in the card builder
  keeps a card's own period. Cards that do not simply follow the filters carry a badge, such as
  "As of today", "Last 30 days" or "Ignores dashboard filters".
- Time to fill, recent hires and the month-by-month charts follow the dashboard dates. A widget with
  its own date range now still follows the department filter.
- "Explain this" and "View source" describe the number under the filters on screen.
- Users land on the dashboard after sign-in.
- Refreshed app shell and dashboard UI.
- `/api/health` is public; the worker loads `.env` in development.

### Fixed
- Counts broken down by period and a second field, such as hires by month and department, are now
  stacked as chosen instead of falling back to lines.
- Google Sheets and Airtable syncs now save employment type and status. Both columns could be mapped
  but were never read, so everyone had no employment type and counted as active. Sync the source
  again to fill them in.
- Employment type and status are read the same way from every source, ignoring case, spaces, hyphens
  and underscores, with common other names (FT, Permanent, Contract, Freelance, Terminated, Maternity
  leave). A value Koora does not know is kept and shown on Data quality, once per value with the
  number of people, instead of a line per person that did not say what the value was.
- A Google Sheets source is named after its spreadsheet instead of the spreadsheet's ID. A name
  someone chose is kept.
- Pages no longer fail at random with "Something went wrong" when the database runs out of
  connections: web servers hold fewer of them, give them back when idle, and wait and retry when
  the database is full.
- The Imports page lists the organisation's real uploads and syncs instead of placeholder rows, and
  the import pages are readable on the dark theme. The import summary no longer subtracts failed
  rows twice.
- Data quality clears its error message when a new check succeeds.
- Selecting several departments filtered by the first one only, and offer acceptance, time to fill,
  the pipeline funnel, the breakdown charts and the tables ignored the department altogether (D0.1).
- A date range now includes all of its last day.
- Signing in on the admin address now opens the console instead of a 404 (O5).
- Google Sheets sources without an ID column no longer add everyone again on every sync: rows now match existing people by ID, then email, then name (F3.5).
- Re-importing a file with a column no longer mapped now clears the field it used to fill.
- The app had no way to sign out; the top bar now has a Sign out button.
- The Clerk `user.created` webhook acknowledges users that already exist instead of failing, so
  Clerk doesn't retry it forever.
- Dashboard "Save failed.": a dashboard that had never been saved sent `id: null`, which the
  layout API rejected, so every autosave failed and the layout was never stored. The API now
  accepts it and the canvas no longer sends it; route tests cover the case.
- TS6059 `rootDir` errors in `packages/connectors` and `packages/analytics`, plus missing Node types
  in `packages/ai`, `packages/db` and `packages/storage`, so the whole workspace type-checks.
- Google Sheets sync reads the first tab by its real name instead of assuming `Sheet1`.
- Upload accept filter includes MIME types so Safari can pick CSV and Excel files.
- Prisma query engine shipped in Vercel functions; `react-resizable` declared so its CSS resolves.

## [0.2.0] — Phase 2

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
