#!/usr/bin/env node
/**
 * Migration runner (idempotent, version-tracked).
 *
 *   node server/scripts/migrate.mjs [--seed-only]
 *
 * Safe to run on every deploy: already-applied migrations are skipped, and a
 * changed applied migration aborts with a clear message instead of drifting.
 */
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { appliedMigrations, currentVersion, runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';

const config = loadConfig();
const db = openDatabase({ path: config.databasePath });

try {
  const before = currentVersion(db);
  const result = runMigrations(db);
  const seed = seedReferenceData(db);

  console.log(
    JSON.stringify({
      level: 'info',
      event: 'migrate',
      database: config.databasePath,
      version_before: before,
      version_after: currentVersion(db),
      applied: result.applied,
      skipped: result.skipped,
      plans_inserted: seed.plansInserted,
      settings_inserted: seed.settingsInserted,
      migrations: appliedMigrations(db).map((row) => ({ version: row.version, name: row.name, applied_at: row.applied_at })),
    }),
  );
} catch (error) {
  console.error(JSON.stringify({ level: 'error', event: 'migrate', error: error.message }));
  process.exitCode = 1;
} finally {
  db.close();
}
