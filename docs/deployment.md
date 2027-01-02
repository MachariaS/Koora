# Deploying Koora

How Koora runs in production, which accounts it needs, and the order to set them up in.

## What runs where

Everything runs in **Europe** (Heroku `eu` and Vercel `dub1`, both in Dublin), the closest option to East Africa.

```
                 ┌──────────────────────────┐
 users ──https──▶│ Vercel: apps/web (Next)  │──── Clerk (auth)
                 └──────┬─────────┬─────────┘
                        │         │ upload CSV/XLSX
             enqueue job│         ▼
                        │   Cloudflare R2 (import files)
                        ▼         ▲
                 ┌──────────────────────────┐
                 │ Heroku app "koora-worker"│
                 │  worker dyno (Docker)    │
                 │  Heroku Postgres  ◀──────┼── web reads/writes too
                 │  Heroku Key-Value (Redis)│◀── web enqueues jobs
                 └──────────────────────────┘
```

| Piece | Service | Plan | Monthly cost |
|---|---|---|---|
| Web app | Vercel | Hobby (free) → Pro when you charge customers | $0 → $20 |
| Worker | Heroku | Eco dyno | $5 |
| Database | Heroku Postgres | Essential-0 (1 GB, 20 connections) | $5 |
| Queue | Heroku Key-Value Store | Mini (25 MB) | $3 |
| Import files | Cloudflare R2 | Free tier (10 GB) | $0 |
| Domain | Name.com or .TECH | Free for 1 year (GitHub Student Pack) | $0 |
| Auth | Clerk | Pro (GitHub Student Pack) | $0 |

The three Heroku items add up to $13, which the Student Pack's $13/month credit covers for 24 months.

---

## Accounts checklist

| # | Account | Plan | How |
|---|---|---|---|
| 1 | GitHub Student Developer Pack | — | Claim at education.github.com/pack. Everything below that says "Pack" depends on it |
| 2 | Domain: Name.com or get.tech | Free 1 year (Pack) | Claim through the Pack page |
| 3 | Clerk | Pro (Pack) | Use your existing Clerk account; redeem the Pack offer |
| 4 | Heroku | $13/mo credit for 24 months (Pack) | Sign up, then link GitHub Student at heroku.com/github-students. Heroku may ask for a card to verify |
| 5 | Cloudflare | Free (R2 needs a payment method on file) | dash.cloudflare.com |
| 6 | Vercel | Hobby now, Pro later | Sign up with GitHub |
| 7 | Google Cloud | Free | Existing project for Google Sheets OAuth |
| 8 | Groq / Gemini | Free tiers | Existing keys; create separate production keys |
| 9 | Sentry (later) | Student offer (Pack) | For error tracking once the app is live |

**When to pay for Pro:**
- **Vercel Pro ($20/mo):** before the first paying customer. The Hobby plan is for non-commercial use only.
- **Heroku Basic dyno ($7) and Postgres Essential-1:** once the 1 GB database or the Eco hour pool gets tight.
- **Everything else:** free tiers or Pack plans are enough until you have real usage.

---

## Setup, in order

### 1. Domain
Claim the free domain (e.g. `koora.app` or `koora.tech`, whichever is available). Keep DNS at the registrar for now. You'll add records for Vercel (step 5) and Clerk (step 2).

### 2. Clerk production instance

Production runs on Clerk's **production** instance (`pk_live_` / `sk_live_` keys) on `koorahr.me`.
The development instance (`pk_test_`) is for local work only: it has low limits, shows a
"Development mode" badge and keeps users in a separate list.

**Set up the instance** (Clerk Dashboard):
1. Your app → instance switcher at the top → **Create production instance**. Choose to clone the
   development instance's settings, so sign-in methods and appearance match.
2. Domain: `koorahr.me`. Clerk lists DNS records (CNAMEs for `clerk.`, `accounts.` and the email
   records). Add every one at the registrar, then wait for **Domains** to show them all verified
   (usually minutes, up to a day).
3. Google sign-in: production needs your own OAuth client. In Google Cloud → APIs & Services →
   **Credentials**, create an *OAuth client ID* (Web application) and add the **Authorized
   redirect URI** that Clerk shows under SSO connections → Google. Paste the client ID and secret
   into Clerk there. This is separate from the client the Google Sheets connector uses.
4. **Paths:** sign-in `/sign-in`, sign-up `/sign-up`, after sign-in and sign-up `/dashboard`, as in
   Vercel's `NEXT_PUBLIC_CLERK_*_URL` variables.

**Move existing users across** (do steps 5–8 together; between 6 and 8 the site sends signed-in
users to an error page, so it's a two-minute window):

5. Dry run, from your machine. It reports how many users it would move and changes nothing:

   ```bash
   scripts/move-clerk-users.sh --dry-run
   ```

   It asks for the `sk_live_` key without showing it and reads the database address from Heroku,
   in any shell.

   It creates each Koora user in the production instance (by email, no password) and points their
   row at the new Clerk ID, so they keep their organisation and data. It is safe to rerun, and any
   user it skips is listed with the reason.
6. Run it for real: `scripts/move-clerk-users.sh` (no `--dry-run`).
7. Switch the web app's keys and redeploy (the publishable key is built into the page, so the
   redeploy is required):

   ```bash
   scripts/set-secret.sh NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY web   # pk_live_…
   scripts/set-secret.sh CLERK_SECRET_KEY web                    # sk_live_…
   ```

   Then Vercel → Deployments → latest production deployment → ⋯ → **Redeploy**.
8. Check: `curl -s https://koorahr.me/sign-in | grep -o 'pk_live_' | head -1` prints `pk_live_`.
   Sign in with the same email as before (email code or Google) and your dashboards and employees
   are there.

**Webhook (optional).** The app creates a user's row on their first visit, so the webhook isn't
needed. If you add one (step 6 of this guide), it acknowledges users that already exist.

### 3. Heroku: worker, Postgres and Redis

Using the Heroku CLI (`brew tap heroku/brew && brew install heroku`, then `heroku login`):

```bash
heroku create koora-worker --region eu
heroku stack:set container -a koora-worker

heroku addons:create heroku-postgresql:essential-0 -a koora-worker
heroku addons:create heroku-redis:mini -a koora-worker   # Key-Value Store

heroku ps:type worker=eco -a koora-worker
heroku config:set -a koora-worker \
  REDIS_TLS_INSECURE=true \
  STORAGE_DRIVER=s3 S3_BUCKET_NAME=koora-imports AWS_REGION=auto \
  S3_ENDPOINT=https://<account-id>.r2.cloudflarestorage.com \
  AWS_ACCESS_KEY_ID=… AWS_SECRET_ACCESS_KEY=… \
  AI_PROVIDER=groq GROQ_API_KEY=… GEMINI_API_KEY=…
```

`DATABASE_URL` and `REDIS_URL` are set automatically by the add-ons.

**Deploy:** in the Heroku dashboard, open **Deploy → GitHub**, connect `MachariaS/Koora`, and enable automatic deploys from `production` (or `staging` while testing). Heroku builds the root `Dockerfile` (see `heroku.yml`). The **release** step runs `prisma migrate deploy` before each new version starts, so database migrations apply automatically.

After the first deploy:
```bash
heroku ps:scale worker=1 -a koora-worker
heroku logs --tail -a koora-worker        # look for "[worker] started"
```

### 4. Cloudflare R2: import file storage
1. Cloudflare → R2 → **Create bucket** `koora-imports`.
2. R2 → **Manage API tokens** → create a token with *Object Read & Write* on that bucket.
3. Note the Access Key ID, Secret Access Key, and the account endpoint `https://<account-id>.r2.cloudflarestorage.com`.
4. R2 → `koora-imports` → **Settings** → **CORS policy** → add the policy below. Browsers upload files straight to the bucket with a signed URL (F3.8), and without it every upload fails with a CORS error in the browser console. Add any other origin the app is served from, such as a custom preview domain.

   ```json
   [
     {
       "AllowedOrigins": ["https://koorahr.me", "http://localhost:3000"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["content-type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

### 5. Vercel: web app
1. **Add New Project** → import `MachariaS/Koora`.
2. **Root Directory:** `apps/web` (Vercel detects Next.js and pnpm). `apps/web/vercel.json` pins functions to `dub1` (Dublin), the same AWS region as Heroku EU, so database calls stay fast.
3. **Production branch:** `production`. `staging` gets preview URLs automatically.

   There is one environment for now: preview builds of `staging` use the **production** database, Redis, storage and Clerk keys, and jobs they queue run on the production worker. Treat `staging` as "production code not yet promoted", not as a sandbox. A separate staging environment is logged in the PRD's not-shipped table.
4. Environment variables:

| Variable | Value |
|---|---|
| `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY` / `CLERK_SECRET_KEY` | Production keys from step 2 |
| `NEXT_PUBLIC_CLERK_SIGN_IN_URL` etc. | Same as `.env.example` |
| `DATABASE_URL` | Heroku's `DATABASE_URL` + `?sslmode=require&connection_limit=3` |
| `REDIS_URL` | Heroku's `REDIS_URL` |
| `REDIS_TLS_INSECURE` | `true` |
| `STORAGE_DRIVER`, `S3_*`, `AWS_*` | Same values as Heroku |
| `NEXT_PUBLIC_APP_URL` | `https://<your-domain>` |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | From Google Cloud |
| `CREDENTIALS_KEYS` | Same value as Heroku (see "Connector credential encryption") |
| `AI_PROVIDER`, `GROQ_API_KEY`, `GEMINI_API_KEY` | Production keys |
| `GEMINI_ALLOW_CUSTOMER_DATA` | Leave unset (see "AI privacy") |
| `PLATFORM_ADMIN_EMAILS` | Comma-separated emails. The first listed person to open a staff page becomes the first super admin, once (O4); after that the list does nothing. Set it with `scripts/set-secret.sh PLATFORM_ADMIN_EMAILS web` |

Get Heroku's URLs with `heroku config:get DATABASE_URL -a koora-worker` (and the same for `REDIS_URL`).

5. **Settings → Domains:** add your domain and create the DNS records Vercel shows at your registrar.

### 5b. privacy@ mailbox

The privacy policy and terms give `privacy@koorahr.me` as the contact address. Mail for
`koorahr.me` goes to Namecheap Private Email (`mx1/mx2.privateemail.com`), so the address is set up
there, not in code:

1. Namecheap → **Private Email** → manage the `koorahr.me` subscription → open the admin panel.
2. **Aliases** (or **Forwarding**): add `privacy` → deliver to your main mailbox.
3. Send a test message to `privacy@koorahr.me` from another account and confirm it arrives.

### 6. Wire up callbacks
- **Clerk webhook:** Dashboard → Webhooks → endpoint `https://<domain>/api/webhooks/clerk`, event `user.created`. Copy the signing secret into Vercel as `CLERK_WEBHOOK_SECRET`.
- **Google OAuth:** add `https://<domain>/api/connectors/google/callback` as an authorised redirect URI. Until Google verifies the app, only test users you list can connect Sheets, and they'll see an "unverified app" warning.

### 7. Smoke test
1. `https://<domain>/api/health` responds.
2. Sign up → you land on the dashboard and a user and organisation row exist.
3. Upload a small CSV → mapping screen appears → import completes. This proves Vercel → R2 → Redis → worker → Postgres works end to end.
4. Connect Google Sheets and Airtable and run a sync.

---

## Connector credential encryption

OAuth tokens and API keys in `DataSource.credentials` are sealed with AES-256-GCM before they reach the database. The key lives only in the environment, in `CREDENTIALS_KEYS`, which must hold **the same value on Heroku and Vercel** (Production and Preview).

**Keep a copy of the key in a password manager.** Without it, every connected source has to be reconnected.

**First setup** (does not print the key):

```bash
KEY="1:$(openssl rand -base64 32)"
heroku config:set -a koora-worker CREDENTIALS_KEYS="$KEY"
printf '%s' "$KEY" | vercel env add CREDENTIALS_KEYS production
printf '%s' "$KEY" | vercel env add CREDENTIALS_KEYS preview
unset KEY
```

Then deploy web and worker, and seal the rows written before encryption existed:

```bash
cd apps/worker
export DATABASE_URL="$(heroku config:get DATABASE_URL -a koora-worker)?sslmode=require"
export CREDENTIALS_KEYS="$(heroku config:get CREDENTIALS_KEYS -a koora-worker)"
node_modules/.bin/tsx src/scripts/encrypt-credentials.ts --dry-run
node_modules/.bin/tsx src/scripts/encrypt-credentials.ts
unset DATABASE_URL CREDENTIALS_KEYS
```

This runs from your machine against the production database. (`heroku run` one-off dynos currently exit without running anything on this app; see the PRD's not-shipped log.)

The script is safe to rerun; it skips rows already sealed with the current key. Until it runs, older plain rows still work.

**Rotating the key:** put a new key first and keep the old one after it, as in `2:<new>,1:<old>`. Set that on Heroku and Vercel and redeploy. Run the script again to re-seal every row with key 2, then remove `1:<old>` from both places.

---

## Adding an HR system template

An HR system with a JSON API is one entry in `packages/connectors/src/templates.ts` and one in
`packages/connectors/src/systems.ts`; no connector code changes.

1. Copy the address, sign-in headers, paging and field names from the system's own documentation. If they
   are not documented, leave the system without a template: it is offered as Request this system.
2. List only the columns Koora needs. The tests refuse pay, bank, identity, family, health and religion columns.
3. Keep `live: false` until a sync with real test keys gives the right headcount, then set it to `true`.

SeamlessHR waits for step 3. Ask support@seamlesshr.com for keys to its test address,
`https://api-sandbox.seamlesshr.app`, and check three things its documentation leaves open: the largest
`limit`, whether people who left are in the list, and what `contract_type` holds.

## Rotating secrets

Rotate every key below when someone who had access leaves, when a key may have leaked (pasted into
a chat, committed, shown in a screenshot), and otherwise once a year. Never paste a key into a
chat or an issue: `scripts/set-secret.sh` reads it hidden from the terminal and sets it on Vercel
(Production and Preview) and/or the Heroku worker.

```bash
scripts/set-secret.sh NAME            # web and worker
scripts/set-secret.sh NAME web        # Vercel only
scripts/set-secret.sh NAME worker     # Heroku only
```

Heroku restarts the worker on its own. **Vercel only reads the new value on the next deploy:**
after changing anything for the web app, redeploy (Vercel → Deployments → latest production
deployment → ⋯ → **Redeploy**, or push to `production`). Then run the smoke test (step 7).

The order for each key is always: create the new one → set it → redeploy → check → revoke the old
one. Revoking first takes the app down.

| Secret | Where it's used | Create the new one | Set it |
|---|---|---|---|
| `DATABASE_URL` | web, worker | `heroku pg:credentials:rotate DATABASE -a koora-worker --confirm koora-worker` (revokes the old password straight away, so the web app is down until Vercel redeploys: about two minutes) | Heroku updates itself. For Vercel: `printf '%s?sslmode=require&connection_limit=3' "$(heroku config:get DATABASE_URL -a koora-worker)" \| scripts/set-secret.sh DATABASE_URL web`, then redeploy |
| `REDIS_URL` | web, worker | `heroku redis:credentials REDIS_URL --reset -a koora-worker` | Heroku updates itself. For Vercel: `heroku config:get REDIS_URL -a koora-worker \| scripts/set-secret.sh REDIS_URL web`, then redeploy |
| `CLERK_SECRET_KEY` | web | Clerk Dashboard → production instance → **API keys** → add a new secret key | `scripts/set-secret.sh CLERK_SECRET_KEY web`, redeploy, sign in to check, then delete the old key in Clerk |
| `CLERK_WEBHOOK_SECRET` | web | Clerk Dashboard → **Webhooks** → endpoint → **Signing secret** → rotate | `scripts/set-secret.sh CLERK_WEBHOOK_SECRET web`, redeploy |
| `GROQ_API_KEY` | web, worker | console.groq.com → **API Keys** → create | `scripts/set-secret.sh GROQ_API_KEY`, redeploy, ask Ask Koora a question, then delete the old key |
| `GEMINI_API_KEY` | web, worker | aistudio.google.com → **API keys** → create | `scripts/set-secret.sh GEMINI_API_KEY`, redeploy, then delete the old key |
| `GOOGLE_CLIENT_SECRET` | web, worker | Google Cloud → APIs & Services → **Credentials** → the OAuth client → **Add secret** | `scripts/set-secret.sh GOOGLE_CLIENT_SECRET`, redeploy, sync a Google Sheet, then disable the old secret. Connected sheets keep working: their tokens aren't tied to the client secret |
| `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (Cloudflare R2) | web, worker | Cloudflare → R2 → **Manage API tokens** → create a token with *Object Read & Write* on `koora-imports` | Set both: `scripts/set-secret.sh AWS_ACCESS_KEY_ID`, then `scripts/set-secret.sh AWS_SECRET_ACCESS_KEY`, redeploy, upload a small CSV, then delete the old token |
| `CREDENTIALS_KEYS` | web, worker | See **Rotating the key** above. It keeps the old key alongside the new one and needs the re-seal script | As described there. Don't overwrite it with a single new key, or every connected source stops working |

Keep a copy of each current value in a password manager, not in a file in this repository.

## AI privacy

Every AI call that carries customer data (column mapping, Ask Koora, card insights) goes through
the privacy layer in `packages/ai/src/privacy.ts`:

- Names, emails, phone numbers and record IDs are swapped for tokens such as `[PERSON_1]` before
  the prompt leaves Koora, and swapped back in the reply. Ask Koora and card insights load the
  organisation's employee, candidate and user names to catch them in free text; column mapping
  swaps sample values from name columns and name-shaped values.
- Such prompts never go to the Gemini free tier, which may use prompts to improve Google's models.
  If Groq is rate-limited the request fails instead of falling back. Set
  `GEMINI_ALLOW_CUSTOMER_DATA=true` only after moving to a paid Gemini plan whose terms allow it.
- To see exactly what is sent, run locally with `AI_LOG_PROMPTS=true`; each prompt is logged after
  redaction. Leave it unset in production.

## Using Mistral

Mistral's free plan accepts much larger prompts than Groq's, which Ask Koora's agent needs.

1. Sign in at console.mistral.ai, choose the free Experiment plan, and turn off training on your
   data in the Admin settings. Then create an API key.
2. `scripts/set-secret.sh MISTRAL_API_KEY both` (paste the key when asked; it is not shown).
3. Set `AI_PROVIDER=mistral` on both apps the same way, and redeploy the web app.

When Mistral times out (30 seconds), is over its rate limit or has an error, the call goes to Groq,
so keep `GROQ_API_KEY` set. To go back to Groq alone, set `AI_PROVIDER=groq`.

## Continuous integration

GitHub Actions (`.github/workflows/ci.yml`) runs on every push and pull request to `staging`, `production` and `main`:

1. `pnpm install --frozen-lockfile` on Node 22
2. `pnpm --filter @koora/db run generate`
3. `prisma db push` into a throwaway Postgres 16 service container (`koora_test`)
4. `pnpm run ci`, which is `turbo typecheck lint test`, with `TEST_DATABASE_URL` pointing at that container

Run the same check locally before pushing with `pnpm run ci`. Vercel's build also runs ESLint, so a lint error fails the web deploy too.

### Running the tests

The import jobs, connector syncs and metrics are tested against a real Postgres, because their
counts and group-bys can't be faked meaningfully. Those suites read `TEST_DATABASE_URL`; without
it they are skipped locally, and in CI (`CI` set) a missing URL fails the run so they can't be
skipped quietly. Never point `TEST_DATABASE_URL` at a database you care about: tests create and
delete their own organisations in it.

```bash
# Once: a throwaway Postgres on port 5433 (separate from the docker-compose one on 5432)
docker run -d --name koora-test-db -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=koora_test \
  -p 5433:5432 postgres:16-alpine
export TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5433/koora_test
DATABASE_URL=$TEST_DATABASE_URL pnpm --filter @koora/db exec prisma db push --skip-generate

pnpm run ci                                  # everything, as CI runs it
pnpm --filter worker test                    # one package
```

After a schema change, run the `prisma db push` line again. `test` runs Vitest with coverage in
`apps/worker`, `packages/connectors` and `packages/analytics`; with a test database each fails
below 70% line coverage on the paths it covers. Connector tests stub the Greenhouse and Airtable
HTTP APIs and the `googleapis` client, and generate a throwaway `CREDENTIALS_KEYS` if none is set,
so no real accounts or keys are needed.

To make a failing check block merges, turn on branch protection for `staging` and `production` in GitHub (Settings → Branches) and require the **Type check, lint, test** check.

---

## Email

The worker (sync failure alerts, weekly digests, scheduled reports) and the web app (team invites) send email through
Resend when `RESEND_API_KEY` and `EMAIL_FROM` are set. Without them nothing breaks: the worker logs
"not sent", and the invite screen shows a sign-up link to send by hand.

1. Verify a sending domain in Resend (free tier) and create an API key.
2. Set the key without pasting it anywhere: `scripts/set-secret.sh RESEND_API_KEY` (web and worker).
3. `printf 'Koora <alerts@your-domain>' | scripts/set-secret.sh EMAIL_FROM`, and on the worker
   `heroku config:set APP_URL=https://<domain> -a koora-worker` for links in emails.
4. Redeploy the web app so Vercel reads the new values.

Invites carry no token: a person joins when they first sign in with a verified email address that
has a waiting invite, so the sign-up link itself is not secret.

Scheduled reports: the worker looks for due reports at 15 minutes past every hour
(`report-schedules`) and sends approved ones with `report-send`, one email per person with the PDF
attached. Three minutes before that, `hiring-snapshots` keeps a count of each organisation's open roles
and candidates by stage when they have changed, for the weekly hiring report to compare with. Each delivery is saved, so a retry only goes to those who were missed. Without the email
settings a report stays approved and its page says it was not sent.

Alerts: at 20 minutes past every hour `nightly-watch` checks the dashboards of each organisation where
five in the morning has passed, and then emails what is new to the people who asked for it. A check
that fails is tried again the next hour, and an email that could not be sent goes out the next night.

## Things to know

- **Alerts (A1)** need migration `20270102120000_alerts`, which adds the tables `Alert`, `AlertSettings` and `AlertMute` and two columns on `Membership`, and no settings. Deploy the worker first: the migration runs in its release step, and the web app reads the new tables on every page. The worker adds the hourly job `nightly-watch` by itself; its log line is `[nightly-watch] checked N, failed N, emailed N`. Every organisation is checked in the first hour after the release. That first check looks at the last six months, so several alerts can appear at once. Alerts about months more than 24 months ago are deleted. The rules are in `packages/analytics/src/unusual.ts` and `watch.ts`, and are explained there.
- **Weekly hiring report (F7)** needs migration `20270101160000_weekly_hiring_report`, which adds `Organisation.weekStart` (1 = Monday, the default) and the `HiringSnapshot` table, and no settings. Deploy the worker first: the migration runs in its release step, and the web app reads the new column. The worker adds the hourly job `hiring-snapshots` by itself. Counts older than 400 days are deleted. When a report of an agency's client is made into a PDF, the worker or the web app fetches the logo from the agency's own address, within 6 seconds and 1 MB, through the same checks as the REST connector; if that fails the PDF shows the agency's name.
- **AI models:** Groq retires models at short notice, and every AI feature then fails with a 404 in the logs (`model … does not exist`). Set `GROQ_MODEL` (default `openai/gpt-oss-120b`) and `GROQ_FAST_MODEL` (default `openai/gpt-oss-20b`) on web and worker to switch. Groq's free plan allows 8,000 tokens a minute and 100 requests a day per model, which is too small for the Agent: one request sends more than that. The Agent needs a paid Groq plan.
- **Hiring imports (K3, K7)** need migration `20261227090000_hiring_imports`. It adds `EXPIRED` to offer statuses, `openings` to jobs (default 1), the source and external ID on applications and offers, with a unique index on each pair, and makes the candidate name optional. Existing rows have no source, so the indexes cannot clash. Deploy the worker first: the migration runs in its release step, and an older worker would import a hiring tab as people. No settings or jobs. The next Greenhouse sync claims the applications it stored before, adds offers, and reads applications for closed jobs too.
- **Push API (D1.3)** needs migration `20261222090000_push_api_source`, which adds the `PUSH_API` source kind, and no settings or jobs. Deploy the worker first so the migration runs before the web app can create such a source. Rows arrive at `/api/public/push/<source id>` with `Authorization: Bearer <key>`; a push is at most 4 MB (the Vercel body limit) and 50,000 rows, and pushes to one source must be at least 10 seconds apart. Each push is stored as a file like an upload, and the one before it is deleted.
- **Any REST API (D1.3)** needs migration `20261221090000_rest_api_source`, which adds the `REST_API` source kind, and no settings or jobs. Deploy the worker first so the migration runs before the web app can create such a source. Koora connects only to public https addresses on port 443, so an API behind a company firewall or VPN cannot be read.
- **Several Airtable tables (F3.2)** needs no migration, settings or jobs. Tokens need the `data.records:read` and `schema.bases:read` scopes. Deploy the worker before the web app: an older worker cannot read a table of other data.
- **Several Google Sheets (F3.2)** needs no migration, settings or jobs, and no new Google permission. Deploy the worker before the web app: an older worker reads the first tab whatever was chosen, and cannot read a tab of other data.
- **AI help with data (D3.4)** needs no migration, settings or jobs. Deploy the worker before the web app: an older worker would ignore the clean-up rules and links chosen on the mapping page.
- **Ask to build or change a card (D3.1)** needs no migration, settings or jobs. The worker shares the changed packages, so deploy it along with the web app.
- **Chart marks and forecasts (D3.3)** need no migration, settings or jobs. The worker shares the changed packages, so deploy it along with the web app.
- **Targets and point explanations (D2.6, D3.2)** need no migration, settings or jobs. The worker shares the changed packages, so deploy it along with the web app.
- **Calculated fields and dataset links (D1.5, D1.4)** need migrations `20261220090000_calculated_fields` and `20261220100000_dataset_links` (applied by the worker's release step, so deploy the worker before the web app). No settings or jobs.
- **Heroku Postgres credentials can rotate** during Heroku maintenance. Heroku updates its own `DATABASE_URL` automatically, but **Vercel's copy does not update**. If the web app suddenly can't reach the database, copy the new URL into Vercel and redeploy.
- **Upload limits: 50 MB for CSV, 10 MB for Excel.** Files go from the browser straight to R2 with a signed URL that is valid for 15 minutes and bound to the file's size and type, so Vercel's 4.5 MB body limit no longer applies. The bucket needs the CORS policy in step 4 of the R2 setup. Excel is capped lower because the worker reads a whole workbook into memory: a 15 MB workbook peaked near 575 MB, over the Eco dyno's 512 MB. Locally, with `STORAGE_DRIVER=local`, uploads still go through the app and are limited to 4 MB.
- **Uploaded files are deleted after 30 days.** The worker's daily `file-retention` job (03:20 UTC) deletes a file once no import has read it for 30 days, and direct uploads that were never imported after 24 hours. Until then an upload's mapping can be edited and the file read again. No R2 lifecycle rule is needed; if you add one, make it longer than 30 days.
- **Share links (F4.3)** need migration `20261213200000_share_links` (applied by the worker's release step). `/share/*` and `/api/public/*` are public in the middleware; everything else under `/api` still needs a session. Shared pages send `noindex` and `no-referrer`.
- **BambooHR (F4.4)** needs no migration or settings: customers enter their own subdomain and API key, sealed with `CREDENTIALS_KEYS` like the other connectors. Syncs run on the worker's existing `connector-sync` job.
- **Help and support inbox (O7)** needs migration `20261216150000_support_threads` (adds `SupportThread`, `SupportMessage` and `SupportSavedReply`). Set `SUPPORT_INBOX_EMAIL` in Vercel (Production) to the address, or comma-separated addresses, that should hear about new questions and replies; without it threads still arrive in the console inbox. Screenshots are stored with the import files (R2) under keys that the file-retention job does not touch.
- **Support access (O6)** needs migration `20261216140000_support_access` (adds `SupportAccessGrant`, `SupportAccessRequest` and the `SUPPORT` audit actor). Grants end by their own date; no job is needed. Access-request emails use the same Resend settings as invites; without them the request still waits in Settings → Security.
- **Console audit trail (O8)** needs migration `20261216130000_admin_audit` (adds `AdminAuditEvent`). Entries are never deleted by a job; nothing else to set up.
- **Admin console (O5)** needs migration `20261216120000_admin_console` (adds `AdminNote`, `Announcement` and `FeatureFlag`). It works at `koorahr.me/admin` straight away. To move it to its own host: add `admin.koorahr.me` to the Vercel project (Domains) with the CNAME record Vercel shows, then set `ADMIN_HOST=admin.koorahr.me` in Vercel (Production) and redeploy. From then on `/admin` on the app answers 404, and the console's sign-in uses `admin.koorahr.me/sign-in`; Clerk's production instance accepts subdomains of `koorahr.me` without extra setup. System health reads the import queues from Redis, so Vercel's `REDIS_URL` must be set (it already is for imports).
- **Organisation settings (O2)** need no migration: they use the O1 profile fields. Settings links can point at a tab with `?tab=profile|contacts|preferences|members|data|agent|billing|security|danger`.
- **Sign-up wizard (O1)** needs migration `20261216110000_organisation_profile`, which adds the organisation profile fields and the `OrganisationContact` table and marks every existing organisation as onboarded, so nobody already using Koora sees the wizard. The website prefill fetches public web pages from the web app and uses the configured AI provider for the industry; it works without an AI key (the industry is left blank).
- **Platform roles (O4)** need migration `20261216100000_platform_roles`. Staff also need an authenticator app, which Koora checks itself (migration `20261219100000_staff_two_factor`, no Clerk plan needed): the first console visit shows a QR code and gives ten single-use backup codes, and each later sign-in session asks for a code, good for 12 hours. Five wrong codes lock it for 15 minutes. Secrets are sealed with `CREDENTIALS_KEYS`; after a key rotation each is re-sealed at that person's next code, so keep the old key until staff have signed in. For a lost phone with no backup codes left, first make sure the request is really from them, then run `DATABASE_URL=... pnpm --filter @koora/db reset-two-factor <email>`. Give later staff a role with `DATABASE_URL=... pnpm --filter @koora/db platform-role <email> SUPPORT` (or `SUPER_ADMIN`, or `NONE` to remove it).
- **Roles and ownership (O3)** need migration `20261216090000_viewer_role_owner_transfer` (applied by the worker's release step) and a worker deploy, so scheduled tasks skip owners who are now Viewers. It adds `VIEWER` to the `Role` enum, three ownership-offer columns on `Organisation`, and turns every pending invite for the Owner role into an Admin invite. Existing Owners are left as they are.
- **Audit log (F4.5)** needs migration `20261215090000_audit_log` (applied by the worker's release step) and a worker deploy for the daily `audit-retention` job (03:40 UTC), which deletes entries older than 12 months. Writing an entry never fails a request: a failed write shows as `[audit] could not record …` in the web or worker logs.
- **Agency workspaces (F4.2)** need migration `20261214090000_memberships` (applied by the worker's release step). It adds the `Membership` table and fills it with one row per existing user from `User.organisationId` and `User.role`, so nobody loses access. `User.organisationId` and `User.role` stay as the organisation a person is working in now, and switching rewrites them. Report logos are https URLs to an image hosted elsewhere; they only reach clients once email (Resend) is set up.
- **Deleting an organisation** (Settings, Owner only) deletes its files from R2 and its rows from Postgres straight away. Rows stay in database backups until those roll off.
- **20-connection limits** on Postgres Essential-0 and Key-Value Mini. `packages/db/src/connections.ts` keeps the app under the Postgres limit: each web instance opens at most 2 connections and closes them after 1 second without a query, the worker opens at most 5, and a query that finds the database full waits and tries again for a few seconds. A lower `connection_limit` in `DATABASE_URL` still wins.
- **Eco hours:** a worker running 24/7 uses about 730 of the 1,000 shared Eco hours per month. If you run a second Eco app, move the worker to a Basic dyno ($7).
- **AWS later:** the same root `Dockerfile` runs on ECS Fargate (`docker build -t koora-worker .`). Switch from R2 to S3 by leaving `S3_ENDPOINT` empty.
