#!/bin/sh
# Reset the hosted demo database to its seeded state.
#
# Run this as a one-off job against the same volume the service uses:
#
#   DATABASE_PATH=/data/regym.db sh deploy/reset-demo.sh
#
# It deletes the database and its WAL files, then re-runs the boot seeding path.
# Only meaningful for a demo instance: it refuses to run unless DEMO_MODE=true.
set -eu

if [ "${DEMO_MODE:-false}" != "true" ]; then
  echo "Refusing to reset: DEMO_MODE is not true. This script is for the demo instance only." >&2
  exit 1
fi

DATABASE_PATH="${DATABASE_PATH:-/data/regym.db}"
DATA_DIR="$(dirname "$DATABASE_PATH")"

echo "Removing $DATABASE_PATH and its WAL/SHM files"
rm -f "$DATABASE_PATH" "$DATABASE_PATH-wal" "$DATABASE_PATH-shm"
rm -f "$DATA_DIR/.demo-seeded"

echo "Applying migrations"
node server/scripts/migrate.mjs

echo "Creating demo accounts"
node server/scripts/demo-accounts.mjs

echo "Seeding demo data"
node server/scripts/demo-data.mjs

date -u +%Y-%m-%dT%H:%M:%SZ > "$DATA_DIR/.demo-seeded"

echo "Reset complete. Restart the service (or it will pick this up on the next boot)."
