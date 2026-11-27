/**
 * Migration runner tests: fresh init, version tracking, idempotency, drift
 * detection, and — importantly — proof that the migrated database has exactly the
 * objects the reviewed design (`docs/schema.sql`) defines.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openDatabase } from '../src/db/index.js';
import { appliedMigrations, checksumOf, currentVersion, loadMigrations, runMigrations } from '../src/db/migrate.js';
import { seedReferenceData, PLAN_SEED, SETTINGS_SEED } from '../src/db/seed.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SCHEMA_ARTEFACT = join(HERE, '..', '..', 'docs', 'schema.sql');

const FIXED_NOW = () => '2026-11-27T00:00:00.000Z';

function freshDb() {
  return openDatabase({ path: ':memory:' });
}

function objectNames(db) {
  const rows = db
    .prepare("SELECT type, name FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' AND name <> 'schema_migrations'")
    .all();
  return rows.map((r) => `${r.type}:${r.name}`).sort();
}

test('fresh database: migrations apply once and are recorded', () => {
  const db = freshDb();
  assert.equal(currentVersion(db), 0, 'nothing applied yet');

  const result = runMigrations(db, { now: FIXED_NOW });
  assert.deepEqual(result.applied, [1]);
  assert.deepEqual(result.skipped, []);
  assert.equal(result.version, 1);
  assert.equal(currentVersion(db), 1);

  const applied = appliedMigrations(db);
  assert.equal(applied.length, 1);
  assert.equal(applied[0].version, 1);
  assert.equal(applied[0].applied_at, FIXED_NOW());
  assert.match(applied[0].checksum, /^[a-f0-9]{64}$/);

  const tables = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name")
    .all()
    .map((r) => r.name);
  for (const expected of ['audit_log', 'members', 'payments', 'plans', 'sessions', 'settings', 'subscriptions', 'users']) {
    assert.ok(tables.includes(expected), `missing table ${expected}`);
  }
  db.close();
});

test('migrations are idempotent: re-running applies nothing', () => {
  const db = freshDb();
  runMigrations(db, { now: FIXED_NOW });
  const second = runMigrations(db, { now: FIXED_NOW });
  assert.deepEqual(second.applied, []);
  assert.deepEqual(second.skipped, [1]);
  assert.equal(currentVersion(db), 1);
  db.close();
});

test('a changed migration file is rejected instead of silently drifting', () => {
  const dir = mkdtempSync(join(tmpdir(), 'regym-migrations-'));
  try {
    const source = loadMigrations();
    for (const migration of source) {
      writeFileSync(join(dir, migration.file), migration.sql);
    }

    const db = freshDb();
    runMigrations(db, { dir, now: FIXED_NOW });

    // Tamper: same version, different content (a trailing comment is enough).
    const firstFile = source[0].file;
    writeFileSync(join(dir, firstFile), `${source[0].sql}\n-- sneaky edit\n`);

    assert.throws(() => runMigrations(db, { dir, now: FIXED_NOW }), /has changed since it was applied/);
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('checksums ignore line-ending differences between platforms', () => {
  const lf = 'CREATE TABLE x (a TEXT);\nSELECT 1;\n';
  const crlf = lf.replace(/\n/g, '\r\n');
  assert.equal(checksumOf(lf), checksumOf(crlf));
});

test('reference seed installs the owner’s plans and settings exactly once', () => {
  const db = freshDb();
  runMigrations(db, { now: FIXED_NOW });

  const first = seedReferenceData(db, { now: FIXED_NOW });
  assert.equal(first.plansInserted, 4);
  assert.equal(first.settingsInserted, Object.keys(SETTINGS_SEED).length);

  const second = seedReferenceData(db, { now: FIXED_NOW });
  assert.equal(second.plansInserted, 0, 'second run inserts nothing');
  assert.equal(second.settingsInserted, 0);

  const plans = db.prepare('SELECT code, price_paise, duration_months FROM plans ORDER BY sort_order').all();
  assert.deepEqual(
    plans.map((p) => [p.code, p.price_paise, p.duration_months]),
    [
      ['1M', 60_000, 1],
      ['3M', 150_000, 3],
      ['6M', 200_000, 6],
      ['1Y', 350_000, 12],
    ],
  );

  const admission = db
    .prepare("SELECT value FROM settings WHERE key = 'billing.admission_fee_paise'")
    .get();
  assert.equal(admission.value, '50000', '₹500 admission fee is configured');

  db.close();
});

test('re-seeding never overwrites the owner’s edited price', () => {
  const db = freshDb();
  runMigrations(db, { now: FIXED_NOW });
  seedReferenceData(db, { now: FIXED_NOW });

  db.prepare("UPDATE plans SET price_paise = 70000 WHERE code = '1M'").run();
  seedReferenceData(db, { now: FIXED_NOW });

  const price = db.prepare("SELECT price_paise FROM plans WHERE code = '1M'").get().price_paise;
  assert.equal(price, 70_000, 'a deploy must not silently revert a price change');
  db.close();
});

test('the migrated schema matches the reviewed design artefact exactly', () => {
  const designed = openDatabase({ path: ':memory:' });
  designed.exec(readFileSync(SCHEMA_ARTEFACT, 'utf8'));

  const migrated = freshDb();
  runMigrations(migrated, { now: FIXED_NOW });

  const designedObjects = objectNames(designed);
  const migratedObjects = objectNames(migrated);
  assert.deepEqual(migratedObjects, designedObjects, 'objects differ between docs/schema.sql and 001_init.sql');

  // Prove the comparison is not vacuous.
  assert.ok(designedObjects.length >= 40, `expected a rich schema, saw ${designedObjects.length} objects`);
  for (const expected of [
    'trigger:trg_member_no_delete',
    'trigger:trg_subscription_immutable',
    'trigger:trg_payment_no_delete',
    'view:v_subscription_money',
    'view:v_member_current',
    'index:uq_sub_admission_once',
  ]) {
    assert.ok(designedObjects.includes(expected), `missing ${expected}`);
  }

  designed.close();
  migrated.close();
});

test('migration files are discovered in numeric order, gaps allowed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'regym-migrations-order-'));
  try {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '002_second.sql'), 'CREATE TABLE second (a INTEGER);');
    writeFileSync(join(dir, '010_tenth.sql'), 'CREATE TABLE tenth (a INTEGER);');
    writeFileSync(join(dir, 'not-a-migration.txt'), 'ignore me');

    const loaded = loadMigrations(dir);
    assert.deepEqual(
      loaded.map((m) => [m.version, m.name]),
      [
        [2, 'second'],
        [10, 'tenth'],
      ],
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a failing migration leaves no partial schema and no recorded version', () => {
  const dir = mkdtempSync(join(tmpdir(), 'regym-migrations-fail-'));
  try {
    writeFileSync(
      join(dir, '001_broken.sql'),
      'CREATE TABLE good (a INTEGER);\nCREATE TABLE oops (a INTEGER, b INTEGER, UNIQUE (a, b), CHECK (a > 0));\nSELECT nonexistent_column FROM nope;',
    );
    const db = freshDb();
    assert.throws(() => runMigrations(db, { dir, now: FIXED_NOW }));
    assert.equal(currentVersion(db), 0, 'failed migration must not be recorded');
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
      .all()
      .map((r) => r.name);
    assert.ok(!tables.includes('good'), 'partial DDL must be rolled back');
    db.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('PLAN_SEED matches the seeded database rows', () => {
  const db = freshDb();
  runMigrations(db, { now: FIXED_NOW });
  seedReferenceData(db, { now: FIXED_NOW });
  const rows = db.prepare('SELECT * FROM plans ORDER BY sort_order').all();
  assert.equal(rows.length, PLAN_SEED.length);
  for (const [index, plan] of PLAN_SEED.entries()) {
    assert.equal(rows[index].code, plan.code);
    assert.equal(rows[index].price_paise, plan.pricePaise);
    assert.equal(rows[index].duration_months, plan.durationMonths);
  }
  db.close();
});
