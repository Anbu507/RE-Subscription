/**
 * Database connection. The ONLY module that knows which SQLite driver is in use
 * (node:sqlite today, better-sqlite3 or pg later — ADR-0009 documents the swap).
 *
 * PRAGMAs are applied per connection and before any transaction:
 *   journal_mode=WAL       readers never block the writer
 *   synchronous=FULL       durability over throughput: this is a money ledger
 *   foreign_keys=ON        off by default in SQLite
 *   busy_timeout=5000      wait instead of failing instantly under contention
 */
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';

/**
 * @param {{ path: string, verbose?: boolean }} options
 * @returns {DatabaseSync}
 */
export function openDatabase({ path, verbose = false }) {
  if (path !== ':memory:') {
    const resolved = isAbsolute(path) ? path : resolve(process.cwd(), path);
    mkdirSync(dirname(resolved), { recursive: true });
    path = resolved;
  }

  const db = new DatabaseSync(path);
  db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = FULL');
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA wal_autocheckpoint = 1000');

  return db;
}

/**
 * Run `fn` inside a write transaction. `BEGIN IMMEDIATE` takes the write lock up
 * front, so a conflict surfaces as busy/idle rather than as a mid-transaction
 * failure. Nested calls are rejected: a transaction boundary is a design decision,
 * not an accident.
 *
 * @template T
 * @param {DatabaseSync} db
 * @param {() => T} fn
 * @returns {T}
 */
export function transaction(db, fn) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    try {
      db.exec('ROLLBACK');
    } catch {
      // A failed rollback means the transaction was already aborted by SQLite.
    }
    throw error;
  }
}

/** @param {DatabaseSync} db */
export function tableNames(db) {
  return db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
}

/** @param {DatabaseSync} db */
export function integrityCheck(db) {
  const rows = db.prepare('PRAGMA integrity_check').all();
  return rows.map((r) => r.integrity_check);
}
