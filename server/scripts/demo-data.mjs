#!/usr/bin/env node
/**
 * Demo data for local development and screenshots — NEVER for production.
 *
 *   node server/scripts/demo-data.mjs [--reset]
 *
 * Creates a believable register: members joined across the last six months, a few
 * archived records, and subscriptions/dues covering the four gate colours. It talks
 * to the database directly because the subscription and payment services do not
 * exist until Phase 4; every row it writes is one the Phase 4 services would accept.
 *
 * Refuses to run when NODE_ENV=production.
 */
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { addDaysISO, endDateFor, todayISO } from '../src/domain/dates.js';

if (process.env.NODE_ENV === 'production') {
  console.error('Refusing to seed demo data in production.');
  process.exit(1);
}

const config = loadConfig();
const db = openDatabase({ path: config.databasePath });
runMigrations(db);
seedReferenceData(db);

const now = new Date().toISOString();
const today = todayISO({ timeZone: config.timeZone });
const reset = process.argv.includes('--reset');

if (reset) {
  // Order matters: children before parents. Triggers forbid DELETE on members,
  // subscriptions, payments and audit rows — so "reset" drops the file instead.
  console.error('--reset is not supported: the schema forbids deleting records. Delete the database file instead.');
  process.exit(1);
}

const plans = Object.fromEntries(db.prepare('SELECT * FROM plans').all().map((plan) => [plan.code, plan]));

/** [code, name, mobile, joinDaysAgo, archiveReason|null] */
const MEMBERS = [
  ['7001', 'Arun Kumar', '9840011001', 3, null],
  ['7002', 'Priya Dharshini', '9840011002', 5, null],
  ['7003', 'Karthik Raja', '9840011003', 9, null],
  ['7004', 'Meena Lakshmi', '9840011004', 12, null],
  ['7005', 'Vignesh S', '9840011005', 18, null],
  ['7006', 'Divya Bharathi', '9840011006', 24, null],
  ['7007', 'Suresh Babu', '9840011007', 31, null],
  ['7008', 'Nandhini R', '9840011008', 38, null],
  ['7009', 'Prakash M', '9840011009', 47, null],
  ['7010', 'Anitha Kumari', '9840011010', 55, null],
  ['7011', 'Rajesh Kannan', '9840011011', 63, null],
  ['7012', 'Sandhya Devi', '9840011012', 72, null],
  ['7013', 'Mohan Raj', '9840011013', 88, 'shifted to Chennai'],
  ['7014', 'Lakshmi Narayanan', '9840011014', 96, 'duplicate entry'],
  ['7015', 'Hari Prasad', '9840011015', 104, null],
  ['7016', 'Gayathri V', '9840011016', 118, null],
];

/** code -> [planCode, startDaysAgo, paidFraction, admissionPaid] */
const SUBSCRIPTIONS = [
  ['7001', '1M', 20, 1], // active, paid
  ['7002', '3M', 40, 1], // active, paid
  ['7003', '1M', 28, 1], // expiring soon (1M ≈ 30 days)
  ['7004', '6M', 10, 1], // active, paid
  ['7005', '1M', 75, 1], // expired
  ['7006', '3M', 5, 0.5], // active, part payment
  ['7007', '1Y', 60, 1], // active
  ['7008', '1M', 45, 1], // expired
  ['7009', '3M', 120, 1], // expired
  ['7010', '6M', 30, 1], // active
];

const insertMember = db.prepare(`
  INSERT INTO members (member_code, name, mobile, join_date, status, archive_reason, archived_at,
                       created_at, updated_at, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)
  ON CONFLICT(member_code) DO NOTHING
`);

let membersAdded = 0;
for (const [code, name, mobile, daysAgo, archiveReason] of MEMBERS) {
  const joinDate = addDaysISO(today, -daysAgo);
  const archivedAt = archiveReason ? `${addDaysISO(today, -Math.floor(daysAgo / 2))}T10:00:00.000Z` : null;
  const result = insertMember.run(
    code,
    name,
    mobile,
    joinDate,
    archiveReason ? 'archived' : 'active',
    archiveReason,
    archivedAt,
    `${joinDate}T10:00:00.000Z`,
    `${joinDate}T10:00:00.000Z`,
  );
  membersAdded += Number(result.changes ?? 0);
}

const findMember = db.prepare('SELECT * FROM members WHERE member_code = ?');
const hasSubscription = db.prepare('SELECT COUNT(*) AS c FROM subscriptions WHERE member_id = ?');
const insertSubscription = db.prepare(`
  INSERT INTO subscriptions
    (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
     start_date, end_date, price_paise, discount_paise, admission_fee_paise, source, created_at, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, 'new', ?, NULL)
`);
const insertPayment = db.prepare(`
  INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, created_at, created_by)
  VALUES (?, ?, ?, ?, ?, ?, ?, NULL)
`);

let subscriptionsAdded = 0;
let paymentsAdded = 0;
let receiptCounter = Number(db.prepare('SELECT COUNT(*) AS c FROM payments').get()?.c ?? 0);

for (const [code, planCode, startDaysAgo, paidFraction] of SUBSCRIPTIONS) {
  const member = findMember.get(code);
  if (!member) continue;
  if (Number(hasSubscription.get(member.id).c) > 0) continue;

  const plan = plans[planCode];
  if (!plan) continue;

  const startDate = addDaysISO(today, -startDaysAgo);
  const endDate = endDateFor(startDate, {
    months: plan.duration_months,
    days: plan.duration_days,
  });

  const result = insertSubscription.run(
    member.id,
    plan.id,
    plan.code,
    plan.name,
    plan.duration_months,
    plan.duration_days,
    startDate,
    endDate,
    plan.price_paise,
    50_000,
    `${startDate}T10:30:00.000Z`,
  );
  subscriptionsAdded += 1;

  const subscriptionId = Number(result.lastInsertRowid);
  const total = plan.price_paise + 50_000;
  const amount = Math.round(total * paidFraction);
  if (amount > 0) {
    receiptCounter += 1;
    insertPayment.run(
      `RE-${today.slice(0, 4)}-${String(receiptCounter).padStart(4, '0')}`,
      member.id,
      subscriptionId,
      amount,
      ['cash', 'upi', 'upi', 'card'][receiptCounter % 4],
      startDate,
      `${startDate}T10:31:00.000Z`,
    );
    paymentsAdded += 1;
  }
}

console.log(
  JSON.stringify(
    {
      level: 'info',
      event: 'demo-data',
      database: config.databasePath,
      members_added: membersAdded,
      subscriptions_added: subscriptionsAdded,
      payments_added: paymentsAdded,
      today,
    },
    null,
    2,
  ),
);

db.close();
