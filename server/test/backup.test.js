/**
 * Backup and restore tests — the part of the system we hope never to need and
 * therefore must rehearse.
 *
 * These exercise the real primitives (`VACUUM INTO`, integrity check, sidecar
 * cleanup) against real files, not mocks.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openDatabase, integrityCheck } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { createBackup, restoreBackup, snapshotCounts, verifyBackup } from '../src/lib/backup.js';

const NOW = '2026-11-27T10:00:00.000Z';

function buildDatabase(dir, name = 'regym.db') {
  const path = join(dir, name);
  const db = openDatabase({ path });
  runMigrations(db, { now: () => NOW });
  seedReferenceData(db, { now: () => NOW });
  db.prepare(
    `INSERT INTO members (member_code, name, mobile, join_date, created_at, updated_at)
     VALUES ('7637', 'Seralathan A', '9876543210', '2026-11-27', ?, ?)`,
  ).run(NOW, NOW);
  db.prepare(
    `INSERT INTO subscriptions
       (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
        start_date, end_date, price_paise, admission_fee_paise, source, created_at)
     VALUES (1, 1, '1M', '1 Month', 1, 0, '2026-11-27', '2026-12-27', 60000, 50000, 'new', ?)`,
  ).run(NOW);
  db.prepare(
    `INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, created_at)
     VALUES ('RE-2026-0001', 1, 1, 110000, 'cash', '2026-11-27', ?)`,
  ).run(NOW);
  return { db, path };
}

function tempDir() {
  return mkdtempSync(join(tmpdir(), 'regym-backup-'));
}

test('a backup is a consistent snapshot that verifies against the live database', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  const { bytes } = createBackup(db, snapshotPath);
  assert.ok(bytes > 0, 'snapshot written');

  const expected = snapshotCounts(db);
  const verified = verifyBackup(snapshotPath, { expectedCounts: expected.counts });

  assert.deepEqual(verified.integrity, ['ok']);
  assert.equal(verified.foreignKeyProblems, 0);
  assert.equal(verified.mismatches.length, 0);
  assert.equal(verified.ok, true);
  assert.equal(verified.counts.members, 1);
  assert.equal(verified.counts.payments, 1);
  assert.equal(verified.paymentsTotalPaise, 110000, 'money survives the snapshot');
  assert.equal(verified.paymentsTotalPaise, expected.paymentsTotalPaise);

  db.close();
});

test('the backup is a snapshot: later writes are not included', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  createBackup(db, snapshotPath);

  db.prepare(
    `INSERT INTO members (member_code, name, join_date, created_at, updated_at)
     VALUES ('9999', 'After Backup', '2026-11-27', ?, ?)`,
  ).run(NOW, NOW);
  assert.equal(snapshotCounts(db).counts.members, 2);

  const verified = verifyBackup(snapshotPath);
  assert.equal(verified.counts.members, 1, 'snapshot does not see later writes');
  db.close();
});

test('restore brings the database back to the snapshot state', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db, path } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  createBackup(db, snapshotPath);

  db.prepare(
    `INSERT INTO members (member_code, name, join_date, created_at, updated_at)
     VALUES ('9999', 'Should Vanish', '2026-11-27', ?, ?)`,
  ).run(NOW, NOW);
  db.close(); // a restore must never run against an open database

  // A stale WAL next to the target would be replayed over the restored file.
  writeFileSync(`${path}-wal`, '');

  restoreBackup(snapshotPath, path);
  assert.ok(!existsSync(`${path}-wal`), 'stale WAL removed before the copy');

  const restored = openDatabase({ path });
  try {
    assert.deepEqual(integrityCheck(restored), ['ok']);
    const codes = restored.prepare('SELECT member_code FROM members ORDER BY id').all().map((r) => r.member_code);
    assert.deepEqual(codes, ['7637'], 'the post-backup member is gone');
    assert.equal(restored.prepare('SELECT COUNT(*) AS c FROM payments').get().c, 1);
    assert.equal(restored.prepare('SELECT value FROM settings WHERE key = ?').get('billing.admission_fee_paise').value, '50000');
    assert.equal(restored.prepare('SELECT MAX(version) AS v FROM schema_migrations').get().v, 1);
  } finally {
    restored.close();
  }
});

test('verification fails when row counts do not match', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  createBackup(db, snapshotPath);

  const verified = verifyBackup(snapshotPath, { expectedCounts: { members: 42 } });
  assert.equal(verified.ok, false);
  assert.equal(verified.mismatches.length, 1);
  assert.deepEqual(verified.mismatches[0], { table: 'members', expected: 42, actual: 1 });
  db.close();
});

test('a backup target that already exists is refused', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  createBackup(db, snapshotPath);
  assert.throws(() => createBackup(db, snapshotPath), /already exists/);
  db.close();
});

test('restoring a missing backup fails loudly instead of wiping the database', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db, path } = buildDatabase(dir);
  db.close();

  assert.throws(() => restoreBackup(join(dir, 'nope.db'), path), /Backup not found/);
  assert.ok(existsSync(path), 'the existing database is untouched');
});

test('a restore cannot be pointed at its own source', (t) => {
  const dir = tempDir();
  t.after(() => rmSync(dir, { recursive: true, force: true }));

  const { db } = buildDatabase(dir);
  const snapshotPath = join(dir, 'snapshot.db');
  createBackup(db, snapshotPath);
  assert.throws(() => restoreBackup(snapshotPath, snapshotPath), /over itself/);
  db.close();
});
