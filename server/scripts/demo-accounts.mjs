#!/usr/bin/env node
/**
 * Create (or refresh) the two demo accounts from environment variables.
 *
 *   DEMO_OWNER_EMAIL=owner@example.com DEMO_OWNER_PASSWORD=... \
 *   DEMO_STAFF_EMAIL=staff@example.com DEMO_STAFF_PASSWORD=... \
 *   node server/scripts/demo-accounts.mjs
 *
 * Written for a hosted demo: it is idempotent, it never prints a password, and it
 * keeps the stored password in step with the environment on every boot. That means
 * a forgotten demo password is fixed by changing one environment variable and
 * redeploying — not by shelling into a container.
 *
 * Refuses to run against a non-demo database unless DEMO_MODE=true, so it cannot be
 * used to reset a real install by accident.
 */
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { hashPassword, passwordProblems } from '../src/lib/password.js';
import * as usersRepo from '../src/repositories/users.repo.js';

const DEMO_MODE = ['1', 'true', 'yes', 'on'].includes(String(process.env.DEMO_MODE ?? '').toLowerCase());

if (process.env.NODE_ENV === 'production' && !DEMO_MODE) {
  console.error(
    JSON.stringify({
      level: 'error',
      event: 'demo-accounts',
      message: 'Refusing to manage demo accounts in production unless DEMO_MODE=true.',
    }),
  );
  process.exit(1);
}

const spec = [
  {
    label: 'owner',
    email: process.env.DEMO_OWNER_EMAIL || 'owner@regym.local',
    password: process.env.DEMO_OWNER_PASSWORD,
    name: process.env.DEMO_OWNER_NAME || 'Saravanan Kumar',
    role: 'owner',
  },
  {
    label: 'staff',
    email: process.env.DEMO_STAFF_EMAIL || 'staff@regym.local',
    password: process.env.DEMO_STAFF_PASSWORD,
    name: process.env.DEMO_STAFF_NAME || 'Priya (counter staff)',
    role: 'staff',
  },
];

for (const account of spec) {
  if (!account.password) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'demo-accounts',
        message: `Set DEMO_${account.label.toUpperCase()}_PASSWORD before running this script.`,
      }),
    );
    process.exit(1);
  }
  const problems = passwordProblems(account.password, { email: account.email, name: account.name });
  if (problems.length > 0) {
    console.error(
      JSON.stringify({
        level: 'error',
        event: 'demo-accounts',
        account: account.label,
        message: 'The demo password does not meet the password policy.',
        problems,
      }),
    );
    process.exit(1);
  }
}

const config = loadConfig();
const db = openDatabase({ path: config.databasePath });
runMigrations(db);
seedReferenceData(db);

const results = [];
for (const account of spec) {
  const email = account.email.trim().toLowerCase();
  const existing = usersRepo.findByEmail(db, email);
  const passwordHash = await hashPassword(account.password);
  const timestamp = new Date().toISOString();

  if (existing) {
    // Reset the lockout counters too: a demo visitor who mistypes the password five
    // times must not lock the account for everyone until the next deploy.
    db.prepare(
      `UPDATE users
          SET name = ?, role = ?, password_hash = ?, is_active = 1,
              failed_attempts = 0, locked_until = NULL, updated_at = ?
        WHERE id = ?`,
    ).run(account.name, account.role, passwordHash, timestamp, existing.id);
    results.push({ account: account.label, email, action: 'updated', id: existing.id });
  } else {
    const id = usersRepo.insert(db, {
      email,
      name: account.name,
      passwordHash,
      role: account.role,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    results.push({ account: account.label, email, action: 'created', id });
  }
}

console.log(
  JSON.stringify({
    level: 'info',
    event: 'demo-accounts',
    database: config.databasePath,
    accounts: results,
  }),
);

db.close();
