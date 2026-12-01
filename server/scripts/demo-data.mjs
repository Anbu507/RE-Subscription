#!/usr/bin/env node
/**
 * Fill a development database with demo members, subscriptions and payments.
 *
 *   node server/scripts/demo-data.mjs
 *
 * The rows themselves live in src/db/demo-data.js so the presentation instance
 * (scripts/demo.mjs) can reuse them. Refuses to run when NODE_ENV=production, and
 * is idempotent: existing Member IDs and existing subscriptions are left alone.
 */
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { seedDemoData } from '../src/db/demo-data.js';
import { todayISO } from '../src/domain/dates.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}

const config = loadConfig();
const db = openDatabase({ path: config.databasePath });
runMigrations(db);
seedReferenceData(db);

const result = seedDemoData(db, { today: todayISO({ timeZone: config.timeZone }) });

console.log(JSON.stringify({ level: 'info', event: 'demo-data', database: config.databasePath, ...result }, null, 2));

db.close();
