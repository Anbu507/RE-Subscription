#!/usr/bin/env node
/**
 * Fill a database with demo members, subscriptions and payments.
 *
 *   node server/scripts/demo-data.mjs                 # development database
 *   DEMO_MODE=true node server/scripts/demo-data.mjs  # an explicitly-demo deployment
 *
 * The rows themselves live in src/db/demo-data.js so the presentation instance
 * (scripts/demo.mjs) and the hosted demo reuse exactly the same synthetic records.
 *
 * Safety rules:
 *  - refuses to run when NODE_ENV=production, unless DEMO_MODE=true is set explicitly;
 *  - idempotent: existing Member IDs and the periods already recorded are left alone,
 *    so running it twice cannot duplicate a member or take money twice.
 */
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { seedDemoData } from '../src/db/demo-data.js';
import { todayISO } from '../src/domain/dates.js';

const DEMO_MODE = ['1', 'true', 'yes', 'on'].includes(String(process.env.DEMO_MODE ?? '').toLowerCase());

if (process.env.NODE_ENV === 'production' && !DEMO_MODE) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'demo-data',
      message: 'Refusing to seed demo data in production. Set DEMO_MODE=true if this really is a demo instance.',
    }),
  );
  process.exit(1);
}

const config = loadConfig();
const db = openDatabase({ path: config.databasePath });
runMigrations(db);
seedReferenceData(db);

const result = seedDemoData(db, { today: todayISO({ timeZone: config.timeZone }) });

console.log(
  JSON.stringify(
    {
      level: 'info',
      event: 'demo-data',
      database: config.databasePath,
      demo_mode: DEMO_MODE,
      ...result,
    },
    null,
    2,
  ),
);

db.close();
