#!/usr/bin/env bash
# Point every Koora user at the Clerk production instance, in one command.
# Asks for the sk_live_ key without showing it, and reads the production
# database address from Heroku itself, so nothing ends up on screen or in history.
#
#   scripts/move-clerk-users.sh --dry-run   # report only, changes nothing
#   scripts/move-clerk-users.sh             # the real run
#
# See "Moving to the Clerk production instance" in docs/deployment.md.
set -euo pipefail

HEROKU_APP="${HEROKU_APP:-koora-worker}"
root="$(cd "$(dirname "$0")/.." && pwd)"

read -rsp "Clerk production secret key (sk_live_…, hidden): " CLERK_PRODUCTION_SECRET_KEY
echo
if [[ "$CLERK_PRODUCTION_SECRET_KEY" != sk_live_* ]]; then
  echo "That is not a production key: it should start with sk_live_." >&2
  exit 2
fi

DATABASE_URL="$(heroku config:get DATABASE_URL -a "$HEROKU_APP")"
if [ -z "$DATABASE_URL" ]; then
  echo "Could not read DATABASE_URL from Heroku app $HEROKU_APP (run 'heroku login'?)." >&2
  exit 1
fi
case "$DATABASE_URL" in *sslmode=*) ;; *\?*) DATABASE_URL="$DATABASE_URL&sslmode=require" ;; *) DATABASE_URL="$DATABASE_URL?sslmode=require" ;; esac

export CLERK_PRODUCTION_SECRET_KEY DATABASE_URL
cd "$root/apps/worker"
exec node_modules/.bin/tsx src/scripts/move-users-to-clerk-production.ts "$@"
