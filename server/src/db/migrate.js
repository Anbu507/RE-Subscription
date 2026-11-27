/**
 * Migration runner.
 *
 * Guarantees:
 *   - migrations are applied in ascending numeric order, once each;
 *   - each migration runs inside its own transaction (DDL included), so a failure
 *     leaves no half-migrated database;
 *   - an applied migration whose file content changed is a hard error, not a
 *     silent drift (checksums are stored);
 *   - re-running is a no-op — this is safe to call on every boot;
 *   - line endings are normalised before hashing, so a Windows checkout and a Linux
 *     host hash the same migration identically.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { transaction } from './index.js';

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), 'migrations');

const MIGRATION_FILE = /^(\d{3,})_([\w.-]+)\.sql$/;

/** @param {string} sql */
function normaliseForHash(sql) {
  return String(sql).replace(/\r\n/g, '\n');
}

/** @param {string} sql */
export function checksumOf(sql) {
  return createHash('sha256').update(normaliseForHash(sql), 'utf8').digest('hex');
}

/**
 * @param {string} [dir]
 * @returns {{version:number, name:string, file:string, sql:string}[]}
 */
export function loadMigrations(dir = MIGRATIONS_DIR) {
  const files = readdirSync(dir)
    .filter((file) => MIGRATION_FILE.test(file))
    .map((file) => {
      const match = MIGRATION_FILE.exec(file);
      return { version: Number(match[1]), name: match[2], file, path: join(dir, file) };
    })
    .sort((a, b) => a.version - b.version);

  const seen = new Set();
  return files.map(({ version, name, file, path }) => {
    if (seen.has(version)) throw new Error(`Duplicate migration version ${version} (${file})`);
    seen.add(version);
    return { version, name, file, sql: readFileSync(path, 'utf8') };
  });
}

/**
 * @param {import('node:sqlite').DatabaseSync} db
 * @param {object} [options]
 * @param {string} [options.dir]
 * @param {() => string} [options.now]  injectable clock for deterministic tests
 * @returns {{applied:number[], skipped:number[], version:number}}
 */
export function runMigrations(db, { dir = MIGRATIONS_DIR, now = () => new Date().toISOString() } = {}) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    INTEGER PRIMARY KEY,
      name       TEXT    NOT NULL,
      checksum   TEXT    NOT NULL,
      applied_at TEXT    NOT NULL
    )
  `);

  /** @type {Map<number, string>} */
  const applied = new Map(
    db.prepare('SELECT version, checksum FROM schema_migrations').all().map((row) => [row.version, row.checksum]),
  );

  const migrations = loadMigrations(dir);
  const result = { applied: [], skipped: [], version: 0 };

  for (const migration of migrations) {
    const checksum = checksumOf(migration.sql);
    const existing = applied.get(migration.version);

    if (existing !== undefined) {
      if (existing !== checksum) {
        throw new Error(
          `Migration ${migration.file} has changed since it was applied ` +
            `(stored checksum ${existing.slice(0, 12)}…, file ${checksum.slice(0, 12)}…). ` +
            'Never edit an applied migration — add a new one.',
        );
      }
      result.skipped.push(migration.version);
      result.version = Math.max(result.version, migration.version);
      continue;
    }

    transaction(db, () => {
      db.exec(migration.sql);
      db.prepare(
        'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
      ).run(migration.version, migration.name, checksum, now());
    });
    result.applied.push(migration.version);
    result.version = Math.max(result.version, migration.version);
  }

  return result;
}

/**
 * Current schema version (0 = nothing applied yet).
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function currentVersion(db) {
  const hasTable = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!hasTable) return 0;
  const row = db.prepare('SELECT MAX(version) AS version FROM schema_migrations').get();
  return row?.version ?? 0;
}

/**
 * Applied migrations, newest first — used by /health and by the backup script.
 * @param {import('node:sqlite').DatabaseSync} db
 */
export function appliedMigrations(db) {
  const hasTable = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = 'schema_migrations'")
    .get();
  if (!hasTable) return [];
  return db
    .prepare('SELECT version, name, checksum, applied_at FROM schema_migrations ORDER BY version DESC')
    .all();
}
