#!/usr/bin/env node
/**
 * Nightly backup: consistent snapshot + verification, then report JSON on stdout.
 *
 *   node server/scripts/backup.mjs [--out var/backups] [--keep 14]
 *
 * Exit code 1 means the backup or its verification failed — wire this to your
 * monitor (systemd timer + alert, see docs/RUNBOOK.md §3.3).
 */
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { createBackup, snapshotCounts, verifyBackup } from '../src/lib/backup.js';

function argValue(name, fallback) {
  const index = process.argv.indexOf(`--${name}`);
  if (index === -1) return fallback;
  return process.argv[index + 1] ?? fallback;
}

function timestamp(date) {
  return date.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

const config = loadConfig();
const outDir = resolve(argValue('out', 'var/backups'));
const keep = Number(argValue('keep', '14'));
mkdirSync(outDir, { recursive: true });

const db = openDatabase({ path: config.databasePath });
let exitCode = 0;

try {
  const target = join(outDir, `regym-${timestamp(new Date())}.db`);
  const { bytes } = createBackup(db, target);
  const expected = snapshotCounts(db);
  const result = verifyBackup(target, { expectedCounts: expected.counts });
  const matchesMoney = result.paymentsTotalPaise === expected.paymentsTotalPaise;

  console.log(
    JSON.stringify({
      level: result.ok && matchesMoney ? 'info' : 'error',
      event: 'backup',
      path: target,
      bytes,
      integrity: result.integrity,
      row_counts: result.counts,
      payments_total_paise: result.paymentsTotalPaise,
      money_matches_live: matchesMoney,
      ok: result.ok && matchesMoney,
    }),
  );

  if (!result.ok || !matchesMoney) exitCode = 1;

  // Retention: keep the newest N snapshots, never touch anything else.
  const snapshots = readdirSync(outDir)
    .filter((file) => /^regym-.*\.db$/.test(file))
    .map((file) => ({ file, mtime: statSync(join(outDir, file)).mtimeMs }))
    .sort((a, b) => b.mtime - a.mtime);

  for (const stale of snapshots.slice(Math.max(keep, 1))) {
    rmSync(join(outDir, stale.file), { force: true });
  }
} catch (error) {
  console.error(JSON.stringify({ level: 'error', event: 'backup', error: error.message }));
  exitCode = 1;
} finally {
  db.close();
}

process.exit(exitCode);
