#!/usr/bin/env bash
# Puts this Mac's Ollama model online for Koora, behind a key.
#
#   scripts/ollama-gate/start.sh          # start the gate and the tunnel
#   scripts/ollama-gate/start.sh stop     # take it offline (Koora falls back to Groq)
#
# Needs Ollama running, Caddy (brew install caddy) and Tailscale signed in.
# The key is kept in ~/.koora/ollama-gate-token and never printed. Give it to
# Koora with:
#   scripts/set-secret.sh OLLAMA_API_KEY both < ~/.koora/ollama-gate-token
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
token_file="$HOME/.koora/ollama-gate-token"
port=11435

if [ "${1:-}" = "stop" ]; then
  tailscale funnel --https=443 off 2>/dev/null || true
  pkill -f "caddy run --config $here/Caddyfile" 2>/dev/null || true
  echo "Offline. Koora uses Groq until you start it again."
  exit 0
fi

command -v caddy >/dev/null || { echo "Install Caddy first: brew install caddy" >&2; exit 1; }
command -v tailscale >/dev/null || { echo "Install Tailscale and sign in first." >&2; exit 1; }
curl -sf -m 3 http://127.0.0.1:11434/api/version >/dev/null || { echo "Ollama is not running on this Mac." >&2; exit 1; }

if [ ! -s "$token_file" ]; then
  mkdir -p "$(dirname "$token_file")" && chmod 700 "$(dirname "$token_file")"
  (umask 077 && openssl rand -hex 32 > "$token_file")
  echo "Made a new key in $token_file. Give it to Koora:"
  echo "  scripts/set-secret.sh OLLAMA_API_KEY both < $token_file"
fi

# Publish the gate over HTTPS. Only the gate's port, never Ollama's.
tailscale funnel --bg --https=443 "http://127.0.0.1:$port"
host="$(tailscale status --json | sed -n 's/.*"DNSName": *"\([^"]*\)\.".*/\1/p' | head -1)"
echo "Koora's OLLAMA_BASE_URL: https://$host/v1"
echo "Gate running. Keep this window open; Ctrl-C takes it offline."

# caffeinate keeps the Mac awake while the gate runs.
OLLAMA_GATE_TOKEN="$(cat "$token_file")" exec caffeinate -is caddy run --config "$here/Caddyfile" --adapter caddyfile
