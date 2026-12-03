#!/bin/sh
# Container entrypoint.
#
# Boot order matters and mirrors server/src/server.js:
#   1. migrate (idempotent, version-tracked) — never start on a stale schema;
#   2. in DEMO_MODE, create the demo accounts and seed synthetic data ONCE;
#   3. start the server, which seeds reference data and serves the SPA.
#
# A failure in any step exits non-zero, so the platform restarts the container
# instead of running a half-configured instance.
set -eu

DATABASE_PATH="${DATABASE_PATH:-/data/regym.db}"
DATA_DIR="$(dirname "$DATABASE_PATH")"
MARKER="$DATA_DIR/.demo-seeded"

log() {
  printf '{"level":"info","event":"entrypoint","message":"%s"}\n' "$1"
}

mkdir -p "$DATA_DIR"

# A mounted volume is what makes the database survive redeploys. Say so plainly in
# the log when it is missing, because the symptom (data vanishing after a restart)
# is otherwise baffling.
if [ ! -w "$DATA_DIR" ]; then
  echo "{\"level\":\"error\",\"event\":\"entrypoint\",\"message\":\"Database directory $DATA_DIR is not writable\"}" >&2
  exit 1
fi

if command -v mountpoint >/dev/null 2>&1 && ! mountpoint -q "$DATA_DIR" 2>/dev/null; then
  log "warning: $DATA_DIR does not look like a mounted volume; data will not survive a redeploy"
fi

log "applying migrations to $DATABASE_PATH"
node server/scripts/migrate.mjs

if [ "${DEMO_MODE:-false}" = "true" ]; then
  if [ -f "$MARKER" ]; then
    log "demo data already seeded ($(cat "$MARKER")); leaving it alone"
  else
    log "seeding demo accounts and synthetic demo data (once)"
    node server/scripts/demo-accounts.mjs
    node server/scripts/demo-data.mjs
    date -u +%Y-%m-%dT%H:%M:%SZ > "$MARKER"
    log "demo seeding complete"
  fi
else
  log "DEMO_MODE is off: expecting an owner account to exist already"
fi

log "starting server on port ${PORT:-3000}"
exec node server/src/server.js
