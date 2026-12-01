#!/usr/bin/env node
/**
 * One-command presentation instance.
 *
 *   node server/scripts/demo.mjs            # seeds a demo database and serves it
 *   node server/scripts/demo.mjs --reset    # start from a clean demo database
 *
 * Uses its own database (var/demo/regym-demo.db) so a real register is never
 * touched, prints the laptop and phone URLs plus the sign-in details, and listens
 * on all interfaces so the master can be shown the phone layout from his own phone.
 *
 * Everything except node: builtins is imported dynamically, after the environment
 * is configured, because src/config.js validates the environment when it loads.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, rmSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');

// --- arguments ---------------------------------------------------------------
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const value = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index === -1 ? fallback : (args[index + 1] ?? fallback);
};

const port = Number(value('port', process.env.PORT ?? 3300));
const databaseRelative = value('db', process.env.DATABASE_PATH ?? 'var/demo/regym-demo.db');
const databaseAbsolute = resolve(ROOT, databaseRelative);
const reset = flag('reset');

// --- prerequisites -----------------------------------------------------------
const distIndex = join(ROOT, 'web', 'dist', 'index.html');
if (!existsSync(distIndex)) {
  console.error(
    [
      '',
      'The web application has not been built yet.',
      '',
      '  Run this first:',
      '    pnpm build',
      '',
      '  (or: node node_modules/vite/bin/vite.js build web)',
      '',
    ].join('\n'),
  );
  process.exit(1);
}

if (reset && existsSync(databaseAbsolute)) {
  for (const suffix of ['', '-wal', '-shm']) {
    rmSync(`${databaseAbsolute}${suffix}`, { force: true });
  }
  console.log('Demo database reset.');
}

// --- network ----------------------------------------------------------------
function lanAddresses() {
  /** @type {string[]} */
  const found = [];
  for (const addresses of Object.values(networkInterfaces())) {
    for (const address of addresses ?? []) {
      if (address.family === 'IPv4' && !address.internal) found.push(address.address);
    }
  }
  return found;
}

const lan = lanAddresses();
const origins = [
  `http://localhost:${port}`,
  `http://127.0.0.1:${port}`,
  ...lan.map((address) => `http://${address}:${port}`),
];

// --- environment (must be set before config.js loads) -----------------------
process.env.NODE_ENV = 'development';
process.env.PORT = String(port);
process.env.DATABASE_PATH = databaseAbsolute;
process.env.APP_ORIGIN = origins.join(',');
process.env.COOKIE_SECURE = 'false';
process.env.LOG_LEVEL = process.env.LOG_LEVEL ?? 'warn';

const { loadConfig } = await import('../src/config.js');
const { openDatabase } = await import('../src/db/index.js');
const { runMigrations, currentVersion } = await import('../src/db/migrate.js');
const { seedReferenceData } = await import('../src/db/seed.js');
const { seedDemoData } = await import('../src/db/demo-data.js');
const { todayISO } = await import('../src/domain/dates.js');
const { hashPassword } = await import('../src/lib/password.js');
const { createLogger } = await import('../src/lib/logger.js');
const { createApp } = await import('../src/app.js');
const usersRepo = await import('../src/repositories/users.repo.js');

const config = loadConfig();

// --- database ----------------------------------------------------------------
const db = openDatabase({ path: config.databasePath });
runMigrations(db);
seedReferenceData(db);
const seeded = seedDemoData(db, { today: todayISO({ timeZone: config.timeZone }) });

// --- accounts ----------------------------------------------------------------
const password = value('password', process.env.DEMO_PASSWORD ?? `demo-${randomBytes(6).toString('base64url')}`);
const accounts = [
  { email: 'owner@regym.local', name: 'Saravanan Kumar', role: 'owner' },
  { email: 'staff@regym.local', name: 'Counter Staff', role: 'staff' },
];

const now = new Date().toISOString();
const hash = await hashPassword(password, config.scrypt);
const results = [];
for (const account of accounts) {
  const existing = usersRepo.findByEmail(db, account.email);
  if (existing) {
    // A demo database is disposable: keeping the printed password always correct
    // is worth more than preserving a forgotten one.
    usersRepo.updatePassword(db, existing.id, hash, now);
    usersRepo.updateProfile(db, existing.id, { name: account.name, role: account.role, isActive: 1 }, now);
    results.push({ ...account, created: false });
  } else {
    usersRepo.insert(db, {
      email: account.email,
      name: account.name,
      passwordHash: hash,
      role: account.role,
      createdAt: now,
      updatedAt: now,
    });
    results.push({ ...account, created: true });
  }
}

// --- serve -------------------------------------------------------------------
const logger = createLogger({ level: config.logLevel });
const app = createApp({ db, config, logger, meta: { version: '1.0.0-demo', trustedProxy: false } });

const server = app.listen(config.port, '0.0.0.0', () => {
  const counts = {
    members: Number(db.prepare('SELECT COUNT(*) AS c FROM members').get().c),
    archived: Number(db.prepare("SELECT COUNT(*) AS c FROM members WHERE status = 'archived'").get().c),
    subscriptions: Number(db.prepare('SELECT COUNT(*) AS c FROM subscriptions').get().c),
    payments: Number(db.prepare('SELECT COUNT(*) AS c FROM payments').get().c),
    dues: Number(
      db
        .prepare(
          `SELECT COUNT(*) AS c FROM v_subscription_money WHERE balance_paise > 0 AND settlement <> 'paid'`,
        )
        .get().c,
    ),
  };

  // Plain ASCII on purpose: this may be printed in cmd.exe with a legacy code page,
  // and a mojibake banner in front of the gym master is not worth the prettiness.
  const line = '-'.repeat(64);
  console.log(`\n${line}`);
  console.log('  RE GYM - presentation instance');
  console.log(line);
  console.log(`  Laptop    http://localhost:${config.port}`);
  for (const address of lan) console.log(`  Phone     http://${address}:${config.port}   (same Wi-Fi)`);
  console.log('');
  for (const result of results) {
    console.log(`  Sign in   ${result.email}  /  ${password}   (${result.role})`);
  }
  console.log('');
  console.log(`  Data      ${counts.members} members (${counts.archived} archived), ${counts.subscriptions} subscriptions,`);
  console.log(`            ${counts.payments} payments, ${counts.dues} with dues`);
  console.log(`  Database  ${config.databasePath}`);
  console.log(`  Schema    v${currentVersion(db)}   (separate from the real register)`);
  console.log('');
  console.log('  Seeded this run:', JSON.stringify(seeded));
  console.log('');
  console.log('  Gate colours to show:  7001 active, 7003 expiring, 7005 expired');
  console.log('  Dues badge to show:    7006 (Divya Bharathi)');
  console.log('  Archived records:      7013, 7014  (filter: Archived)');
  console.log('');
  console.log('  Ctrl+C stops the demo.');
  console.log('  Restart clean:  demo.cmd --reset   (or: node server/scripts/demo.mjs --reset)');
  console.log(`${line}\n`);
});

server.on('error', (error) => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `\nPort ${config.port} is already in use. Stop the other process, or run: pnpm demo -- --port 3301\n`,
    );
  } else {
    console.error(`\nCould not start the demo: ${error.message}\n`);
  }
  process.exit(1);
});

let closing = false;
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    if (closing) return;
    closing = true;
    console.log('\nStopping demo…');
    server.close(() => {
      try {
        db.close();
      } catch {
        /* already closed */
      }
      process.exit(0);
    });
    setTimeout(() => process.exit(0), 3000).unref();
  });
}
