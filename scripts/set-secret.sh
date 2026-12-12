#!/usr/bin/env bash
# Set one secret on Vercel (production and preview) and/or the Heroku worker
# without the value appearing on screen, in shell history or in a chat.
#
#   scripts/set-secret.sh GROQ_API_KEY            # both web and worker (default)
#   scripts/set-secret.sh CLERK_SECRET_KEY web    # Vercel only
#   scripts/set-secret.sh REDIS_URL worker        # Heroku only
#
# The value is read silently from the terminal, or from stdin when piped:
#   heroku config:get DATABASE_URL -a koora-worker | scripts/set-secret.sh DATABASE_URL web
#
# Vercel only picks up a changed variable on the next deploy; redeploy afterwards.
# Heroku restarts the worker by itself.
set -euo pipefail

HEROKU_APP="${HEROKU_APP:-koora-worker}"
VERCEL_ENVS=(production preview)

name="${1:-}"
target="${2:-both}"

if [[ ! "$name" =~ ^[A-Z][A-Z0-9_]*$ ]]; then
  echo "usage: $0 NAME [web|worker|both]" >&2
  exit 2
fi
case "$target" in web|worker|both) ;; *) echo "target must be web, worker or both" >&2; exit 2 ;; esac

if [ -t 0 ]; then
  read -rsp "Value for $name (hidden): " value
  echo
else
  IFS= read -r value || true
fi
if [ -z "${value:-}" ]; then
  echo "No value given; nothing changed." >&2
  exit 1
fi

repo_root="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$target" != "worker" ]; then
  for env in "${VERCEL_ENVS[@]}"; do
    # --force overwrites an existing value; --yes applies Preview to every branch.
    printf '%s' "$value" | vercel env add "$name" "$env" --force --yes --cwd "$repo_root" >/dev/null
    echo "✓ Vercel $env: $name set"
  done
fi

if [ "$target" != "web" ]; then
  heroku config:set -a "$HEROKU_APP" "$name=$value" >/dev/null
  echo "✓ Heroku $HEROKU_APP: $name set (worker restarts)"
fi

unset value
