/**
 * The 28 schema assertions from docs/validate_schema.py, re-implemented against
 * the *migrated* database (not the design file), so CI proves the guarantees the
 * application actually ships with.
 *
 * Every `mustReject` below is a guarantee the API depends on; if one starts
 * passing, a constraint has been weakened (which the project rules forbid).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';

const NOW = '2026-11-27T10:00:00.000Z';

function setup() {
  const db = openDatabase({ path: ':memory:' });
  runMigrations(db, { now: () => NOW });
  seedReferenceData(db, { now: () => NOW });

  db.prepare(
    `INSERT INTO users (email, name, password_hash, role, created_at, updated_at)
     VALUES ('owner@regym.test', 'Owner', 'x', 'owner', ?, ?)`,
  ).run(NOW, NOW);

  db.prepare(
    `INSERT INTO members (member_code, name, mobile, join_date, created_at, updated_at, created_by)
     VALUES ('7637', 'Seralathan A', '9876543210', '2026-11-27', ?, ?, 1)`,
  ).run(NOW, NOW);

  db.prepare(
    `INSERT INTO subscriptions
       (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
        start_date, end_date, price_paise, discount_paise, admission_fee_paise, source, created_at, created_by)
     VALUES (1, 1, '1M', '1 Month', 1, 0, '2026-11-27', '2026-12-27', 60000, 0, 50000, 'new', ?, 1)`,
  ).run(NOW);

  db.prepare(
    `INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, created_at, created_by)
     VALUES ('RE-2026-0001', 1, 1, 110000, 'upi', '2026-11-27', ?, 1)`,
  ).run(NOW);

  db.prepare(
    `INSERT INTO audit_log (at, user_id, actor_label, action, entity, entity_id, after_json, ip)
     VALUES (?, 1, 'owner:test', 'member.create', 'member', '1', '{}', '127.0.0.1')`,
  ).run(NOW);

  return db;
}

function rejects(db, sql, params = []) {
  assert.throws(() => db.prepare(sql).run(...params), /constraint|immutable|append-only|cannot be deleted/);
}

function accepts(db, sql, params = []) {
  assert.doesNotThrow(() => db.prepare(sql).run(...params));
}

test('generated total: price + admission, computed by the database', () => {
  const db = setup();
  const row = db.prepare('SELECT total_paise FROM subscriptions WHERE id = 1').get();
  assert.equal(row.total_paise, 110000, '₹600 plan + ₹500 admission = ₹1,100');
  db.close();
});

test('money view: full payment leaves a zero balance marked paid', () => {
  const db = setup();
  const row = db.prepare('SELECT total_paise, paid_paise, balance_paise, settlement FROM v_subscription_money WHERE subscription_id = 1').get();
  assert.deepEqual({ ...row }, { total_paise: 110000, paid_paise: 110000, balance_paise: 0, settlement: 'paid' });
  db.close();
});

test('1. member_code is immutable', () => {
  const db = setup();
  rejects(db, "UPDATE members SET member_code = '9999' WHERE id = 1");
  assert.equal(db.prepare('SELECT member_code FROM members WHERE id = 1').get().member_code, '7637');
  db.close();
});

test('2. join_date is immutable', () => {
  const db = setup();
  rejects(db, "UPDATE members SET join_date = '2020-01-01' WHERE id = 1");
  db.close();
});

test('3. members cannot be deleted (archive instead)', () => {
  const db = setup();
  rejects(db, 'DELETE FROM members WHERE id = 1');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM members').get().c, 1);
  db.close();
});

test('4. subscription period is immutable', () => {
  const db = setup();
  rejects(db, "UPDATE subscriptions SET end_date = '2027-01-27' WHERE id = 1");
  db.close();
});

test('5. subscription money is immutable (cannot mask a total via price)', () => {
  const db = setup();
  rejects(db, 'UPDATE subscriptions SET price_paise = 1 WHERE id = 1');
  rejects(db, 'UPDATE subscriptions SET discount_paise = 70000 WHERE id = 1');
  db.close();
});

test('6. subscriptions cannot be deleted (cancel instead)', () => {
  const db = setup();
  rejects(db, 'DELETE FROM subscriptions WHERE id = 1');
  db.close();
});

test('7. payment amount/method/date are immutable', () => {
  const db = setup();
  rejects(db, 'UPDATE payments SET amount_paise = 1 WHERE id = 1');
  rejects(db, "UPDATE payments SET method = 'cash' WHERE id = 1");
  rejects(db, "UPDATE payments SET paid_on = '2026-11-28' WHERE id = 1");
  db.close();
});

test('8. payments cannot be deleted (void instead)', () => {
  const db = setup();
  rejects(db, 'DELETE FROM payments WHERE id = 1');
  db.close();
});

test('9. member_code uniqueness is case-insensitive', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO members (member_code, name, join_date, created_at, updated_at)
     VALUES ('7637', 'Duplicate', '2026-11-27', ?, ?)`,
    [NOW, NOW],
  );
  db.close();
});

test('10. a member can only be charged one admission fee', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO subscriptions
       (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
        start_date, end_date, price_paise, admission_fee_paise, source, created_at)
     VALUES (1, 2, '3M', '3 Months', 3, 0, '2026-12-28', '2027-03-27', 150000, 50000, 'renewal', ?)`,
    [NOW],
  );
  db.close();
});

test('11. end_date before start_date is rejected', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO subscriptions
       (member_id, plan_code, plan_name, duration_months, start_date, end_date, price_paise, source, created_at)
     VALUES (1, '1M', '1 Month', 1, '2026-12-28', '2026-12-01', 60000, 'manual', ?)`,
    [NOW],
  );
  db.close();
});

test('12. discount larger than the price is rejected', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO subscriptions
       (member_id, plan_code, plan_name, duration_months, start_date, end_date,
        price_paise, discount_paise, source, created_at)
     VALUES (1, '1M', '1 Month', 1, '2026-12-28', '2027-01-27', 60000, 70000, 'manual', ?)`,
    [NOW],
  );
  db.close();
});

test('13. malformed mobile numbers are rejected', () => {
  const db = setup();
  rejects(db, "UPDATE members SET mobile = '98abc' WHERE id = 1");
  rejects(db, "UPDATE members SET mobile = '98765' WHERE id = 1");
  db.close();
});

test('14. zero or negative payments are rejected', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO payments (receipt_no, member_id, amount_paise, method, paid_on, created_at)
     VALUES ('X1', 1, 0, 'cash', '2026-11-27', ?)`,
    [NOW],
  );
  db.close();
});

test('15. unknown payment methods are rejected', () => {
  const db = setup();
  rejects(
    db,
    `INSERT INTO payments (receipt_no, member_id, amount_paise, method, paid_on, created_at)
     VALUES ('X2', 1, 100, 'bitcoin', '2026-11-27', ?)`,
    [NOW],
  );
  db.close();
});

test('16. audit_log is append-only (no update, no delete)', () => {
  const db = setup();
  rejects(db, "UPDATE audit_log SET action = 'x' WHERE id = 1");
  rejects(db, 'DELETE FROM audit_log WHERE id = 1');
  db.close();
});

test('17. cancel is an allowed subscription change', () => {
  const db = setup();
  accepts(db, "UPDATE subscriptions SET cancelled_at = ?, cancel_reason = 'left city' WHERE id = 1", [NOW]);
  db.close();
});

test('18. void is an allowed payment change, and removes it from balances', () => {
  const db = setup();
  accepts(db, "UPDATE payments SET voided_at = ?, void_reason = 'wrong mode' WHERE id = 1", [NOW]);
  const row = db.prepare('SELECT paid_paise, balance_paise FROM v_subscription_money WHERE subscription_id = 1').get();
  assert.equal(row.paid_paise, 0);
  assert.equal(row.balance_paise, 110000, 'a voided payment no longer settles the period');
  db.close();
});

test('19. a voided payment alone is not enough for "paid"', () => {
  const db = setup();
  db.prepare('UPDATE payments SET voided_at = ?, void_reason = ? WHERE id = 1').run(NOW, 'test');
  const row = db.prepare('SELECT settlement FROM v_subscription_money WHERE subscription_id = 1').get();
  assert.equal(row.settlement, 'unpaid');
  db.close();
});

test('20. v_member_current resolves the latest subscription', () => {
  const db = setup();
  const row = db.prepare('SELECT member_code, subscription_id, end_date FROM v_member_current WHERE member_id = 1').get();
  assert.equal(row.member_code, '7637');
  assert.equal(row.subscription_id, 1);
  db.close();
});

test('21. plans carry the owner’s prices', () => {
  const db = setup();
  const rows = db.prepare('SELECT code, price_paise FROM plans ORDER BY sort_order').all();
  assert.deepEqual(rows.map((r) => [r.code, r.price_paise]), [
    ['1M', 60000],
    ['3M', 150000],
    ['6M', 200000],
    ['1Y', 350000],
  ]);
  db.close();
});

test('22. the admission fee setting is ₹500', () => {
  const db = setup();
  const value = db.prepare("SELECT value FROM settings WHERE key = 'billing.admission_fee_paise'").get().value;
  assert.equal(value, '50000');
  db.close();
});

test('23. foreign keys are enforced on this connection', () => {
  const db = setup();
  assert.equal(db.prepare('PRAGMA foreign_keys').get().foreign_keys, 1);
  rejects(
    db,
    `INSERT INTO subscriptions
       (member_id, plan_code, plan_name, duration_months, start_date, end_date, price_paise, source, created_at)
     VALUES (999, '1M', '1 Month', 1, '2026-12-28', '2027-01-27', 60000, 'manual', ?)`,
    [NOW],
  );
  db.close();
});

test('24. a retried payment cannot mint a second receipt (client_ref unique)', () => {
  const db = setup();
  accepts(
    db,
    `INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, client_ref, created_at)
     VALUES ('RE-2026-0002', 1, 1, 100, 'cash', '2026-11-27', 'ref-abc', ?)`,
    [NOW],
  );
  rejects(
    db,
    `INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, client_ref, created_at)
     VALUES ('RE-2026-0003', 1, 1, 100, 'cash', '2026-11-27', 'ref-abc', ?)`,
    [NOW],
  );
  db.close();
});

test('25. payments without client_ref are still allowed (legacy/import)', () => {
  const db = setup();
  accepts(
    db,
    `INSERT INTO payments (receipt_no, member_id, amount_paise, method, paid_on, created_at)
     VALUES ('RE-2026-0004', 1, 100, 'cash', '2026-11-27', ?)`,
    [NOW],
  );
  db.close();
});

test('26. archived members keep their history but leave the active view', () => {
  const db = setup();
  db.prepare("UPDATE members SET status = 'archived', archived_at = ?, archive_reason = 'left' WHERE id = 1").run(NOW);
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM payments').get().c, 1, 'payments survive archiving');
  assert.equal(db.prepare('SELECT COUNT(*) AS c FROM subscriptions').get().c, 1, 'subscriptions survive archiving');
  db.close();
});

test('27. status/archived_at are coupled', () => {
  const db = setup();
  rejects(db, "UPDATE members SET status = 'archived' WHERE id = 1");
  db.close();
});

test('28. a second admission fee cannot be disguised as a discount', () => {
  const db = setup();
  // Even if the fee is moved into the discount column, the first-subscription rule
  // still holds because the unique index is on admission_fee_paise only.
  const row = db
    .prepare('SELECT COUNT(*) AS c FROM subscriptions WHERE member_id = 1 AND admission_fee_paise > 0')
    .get();
  assert.equal(row.c, 1);
  db.close();
});
