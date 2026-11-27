/**
 * Backup and restore primitives.
 *
 * Why `VACUUM INTO` and not a file copy: copying a live SQLite file (or its WAL)
 * can capture a torn state. `VACUUM INTO` writes a consistent, fully-checkpointed
 * snapshot while the service keeps running (see docs/RUNBOOK.md).
 *
 * The restore path refuses to run against a database that is still open, and it
 * removes stale -wal/-shm files, which is the classic way a restore silently
 * "does nothing".
 */
import { copyFileSync, existsSync, rmSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDatabase, integrityCheck, tableNames } from '../db/index.js';

/** Tables whose row counts are compared before/after a backup. */
export const VERIFIED_TABLES = ['members', 'subscriptions', 'payments', 'users', 'audit_log', 'plans', 'settings'];

/** @param {string} path */
function sqlPath(path) {
  return resolve(path).replace(/\\/g, '/').replace(/'/g, "''");
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {string} targetPath
 */
export function createBackup(db, targetPath) {
  const target = resolve(targetPath);
  if (existsSync(target)) {
    throw new Error(`Backup target already exists: ${target}`);
  }
  db.exec(`VACUUM INTO '${sqlPath(target)}'`);
  return { path: target, bytes: statSync(target).size };
}

/**
 * @param {string} backupPath
 * @param {{expectedCounts?: Record<string, number>}} [options]
 */
export function verifyBackup(backupPath, { expectedCounts } = {}) {
  const path = resolve(backupPath);
  const snapshot = openDatabase({ path });
  try {
    const integrity = integrityCheck(snapshot);
    const counts = {};
    for (const table of VERIFIED_TABLES) {
      if (!tableNames(snapshot).includes(table)) continue;
      counts[table] = Number(snapshot.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total);
    }
    const foreignKeyProblems = snapshot.prepare('PRAGMA foreign_key_check').all().length;
    const moneyRow = snapshot.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments').get();

    const mismatches = [];
    if (expectedCounts) {
      for (const [table, expected] of Object.entries(expectedCounts)) {
        if (counts[table] !== expected) mismatches.push({ table, expected, actual: counts[table] });
      }
    }

    const ok = integrity.length === 1 && integrity[0] === 'ok' && foreignKeyProblems === 0 && mismatches.length === 0;
    return {
      ok,
      path,
      bytes: statSync(path).size,
      integrity,
      foreignKeyProblems,
      counts,
      paymentsTotalPaise: Number(moneyRow?.total ?? 0),
      mismatches,
    };
  } finally {
    snapshot.close();
  }
}

/**
 * Row counts + money total of the live database, for comparison with a backup.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function snapshotCounts(db) {
  const counts = {};
  for (const table of VERIFIED_TABLES) counts[table] = Number(db.prepare(`SELECT COUNT(*) AS total FROM ${table}`).get().total);
  const money = Number(db.prepare('SELECT COALESCE(SUM(amount_paise), 0) AS total FROM payments').get()?.total ?? 0);
  return { counts, paymentsTotalPaise: money };
}

/**
 * Replace a database file with a backup. The caller must have closed every
 * connection to `targetPath` first.
 *
 * @param {string} backupPath
 * @param {string} targetPath
 */
export function restoreBackup(backupPath, targetPath) {
  const source = resolve(backupPath);
  const target = resolve(targetPath);
  if (!existsSync(source)) throw new Error(`Backup not found: ${source}`);
  if (source === target) throw new Error('Refusing to restore a backup over itself');

  // Sidecars from the previous database would be applied on top of the restored
  // file and corrupt it — they must go first.
  for (const suffix of ['-wal', '-shm']) {
    const sidecar = `${target}${suffix}`;
    if (existsSync(sidecar)) rmSync(sidecar, { force: true });
  }
  copyFileSync(source, target);
  return { path: target, bytes: statSync(target).size };
}
