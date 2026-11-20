#!/usr/bin/env bash
# Simulates ONE shared auth location WITHOUT cross-container file locks
# (closest to Cloudflare: separate machines, a shared R2/FUSE-style mount):
# each container has its own CODEX_HOME, and this loop copies the newest
# auth.json (by mtime) to the other dirs every INTERVAL seconds, with a plain
# non-atomic overwrite. Logs only short hashes.
#
#   INTERVAL=3 experiments/auth/sync-loop.sh <dir>...
set -euo pipefail
interval="${INTERVAL:-3}"
hash() { sha256sum "$1" | cut -c1-8; }
while true; do
  newest=""
  for dir in "$@"; do
    file="$dir/auth.json"
    if [[ -z "$newest" || "$file" -nt "$newest" ]]; then
      newest="$file"
    fi
  done
  source_hash="$(hash "$newest")"
  copied=0
  for dir in "$@"; do
    file="$dir/auth.json"
    if [[ "$file" != "$newest" && "$(hash "$file")" != "$source_hash" ]]; then
      cat "$newest" >"$file"
      copied=$((copied + 1))
    fi
  done
  if ((copied > 0)); then
    echo "$(date -u +%T.%3N) newest=$(basename "$(dirname "$newest")") hash=$source_hash copied_to=$copied"
  fi
  sleep "$interval"
done
