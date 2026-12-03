/**
 * Phase 5 contract tests: reports and exports.
 *
 * The reports are the numbers the owner will make decisions with, so these tests
 * pin the arithmetic (not the formatting) and the two rules that keep it honest:
 * voided money is not cash, and "collected" is not "sold".
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD, STAFF_PASSWORD } from './helpers.js';
import { buildCsv, escapeCell } from '../src/lib/csv.js';

async function ownerCtx(t) {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  return ctx;
}

/** Register a member with a membership starting on a given date. */
async function sell(ctx, { code, name, mobile, planId = 1, startDate = '2026-11-27', payPaise = 60000, admissionPaise = 0, method = 'cash', joinDate, paidOn }) {
  const response = await ctx.request('POST', '/api/v1/members', {
    body: {
      member_code: code,
      name,
      mobile,
      join_date: joinDate ?? startDate,
      subscription: {
        plan_id: planId,
        start_date: startDate,
        admission_fee_paise: admissionPaise,
        payment: { amount_paise: payPaise, method, paid_on: paidOn ?? startDate },
      },
    },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body;
}

test('the summary separates cash collected from value sold', async (t) => {
  const ctx = await ownerCtx(t);

  // ₹1,100 sold, ₹600 collected: one paid in full, one with a part payment.
  await sell(ctx, { code: '8101', name: 'Paid In Full', mobile: '9840081001', admissionPaise: 50000, payPaise: 110000 });
  await sell(ctx, { code: '8102', name: 'Paid In Part', mobile: '9840081002', admissionPaise: 0, payPaise: 20000 });

  const response = await ctx.request('GET', '/api/v1/reports/summary?from=2026-11-01&to=2026-11-30');
  assert.equal(response.status, 200, JSON.stringify(response.body));
  const data = response.body.data;

  assert.equal(data.collected.totalPaise, 130000, 'cash: 1100 + 200');
  assert.equal(data.collected.count, 2);
  assert.equal(data.sold.totalPaise, 170000, 'sold: 1100 + 600');
  assert.equal(data.sold.memberships, 2);
  assert.equal(data.sold.admissionPaise, 50000);
  assert.equal(data.sold.planPaise, 120000, 'plan value excludes the admission fee');
  assert.equal(data.sold.newMemberships, 2);
  assert.equal(data.sold.renewals, 0);
  assert.equal(data.registrations, 2);
  assert.equal(data.range.days, 30);

  // Outstanding from the part payment is 400 of 600.
  assert.equal(data.outstanding.totalPaise, 40000);
  assert.equal(data.outstanding.count, 1);
  assert.equal(data.outstanding.debtors[0].member_code, '8102');
});

test('a daily series has a bucket for every day, including quiet ones', async (t) => {
  const ctx = await ownerCtx(t);
  await sell(ctx, { code: '8110', name: 'One Day', mobile: '9840081100', startDate: '2026-11-10', payPaise: 60000 });

  const response = await ctx.request('GET', '/api/v1/reports/summary?from=2026-11-08&to=2026-11-12');
  const data = response.body.data;

  assert.equal(data.range.granularity, 'daily');
  assert.equal(data.series.length, 5, 'five calendar days');
  const byDay = Object.fromEntries(data.series.map((row) => [row.key, row]));
  assert.equal(byDay['2026-11-08'].collected_paise, 0);
  assert.equal(byDay['2026-11-10'].collected_paise, 60000);
  assert.equal(byDay['2026-11-10'].sold_paise, 60000);
  assert.equal(byDay['2026-11-10'].memberships, 1);
  assert.equal(byDay['2026-11-10'].registrations, 1);
  assert.deepEqual(
    data.series.map((row) => row.key),
    ['2026-11-08', '2026-11-09', '2026-11-10', '2026-11-11', '2026-11-12'],
  );
});

test('a wide range switches to monthly buckets', async (t) => {
  const ctx = await ownerCtx(t);
  await sell(ctx, { code: '8120', name: 'Wide Range', mobile: '9840081200', startDate: '2026-11-15', payPaise: 60000 });

  const response = await ctx.request('GET', '/api/v1/reports/summary?from=2026-01-01&to=2026-12-31');
  const data = response.body.data;
  assert.equal(data.range.granularity, 'monthly');
  assert.equal(data.series.length, 12);
  assert.equal(data.series[0].key, '2026-01');
  assert.equal(data.series.at(-1).key, '2026-12');
  const november = data.series.find((row) => row.key === '2026-11');
  assert.equal(november.collected_paise, 60000);
  assert.equal(november.memberships, 1);

  // An explicit granularity wins over the automatic one.
  const forced = await ctx.request('GET', '/api/v1/reports/summary?from=2026-11-01&to=2026-11-30&granularity=monthly');
  assert.equal(forced.body.data.series.length, 1);
});

test('voided money is shown but never counted as cash', async (t) => {
  const ctx = await ownerCtx(t);
  const sale = await sell(ctx, { code: '8130', name: 'Void Me', mobile: '9840081300', payPaise: 60000 });
  const paymentId = sale.membership.payment.id;

  await ctx.request('POST', `/api/v1/payments/${paymentId}/void`, { body: { reason: 'wrong member' } });

  const response = await ctx.request('GET', '/api/v1/reports/summary?from=2026-11-01&to=2026-11-30');
  const data = response.body.data;

  assert.equal(data.collected.totalPaise, 0, 'voided cash is not cash');
  assert.equal(data.collected.count, 0);
  assert.equal(data.voided.count, 1, 'but it is reported so the day still adds up');
  assert.equal(data.voided.totalPaise, 60000);
  assert.equal(data.sold.totalPaise, 60000, 'the period was still sold');
  assert.equal(data.outstanding.totalPaise, 60000, 'and is owed again');
});

test('the daily cash-up lists the day receipts and the method split', async (t) => {
  const ctx = await ownerCtx(t);
  await sell(ctx, { code: '8140', name: 'Cash One', mobile: '9840081400', startDate: '2026-11-27', payPaise: 60000, method: 'cash' });
  await sell(ctx, { code: '8141', name: 'Upi One', mobile: '9840081401', startDate: '2026-11-27', payPaise: 60000, method: 'upi' });

  const response = await ctx.request('GET', '/api/v1/reports/daily?date=2026-11-27');
  assert.equal(response.status, 200);
  const data = response.body.data;

  assert.equal(data.date, '2026-11-27');
  assert.equal(data.collected.totalPaise, 120000);
  assert.equal(data.collected.count, 2);
  assert.equal(data.receipts.length, 2);
  assert.equal(data.receipts[0].receipt_no, 'RE-2026-0001');
  const methods = Object.fromEntries(data.by_method.map((row) => [row.method, row.amountPaise]));
  assert.deepEqual(methods, { cash: 60000, upi: 60000 });

  // A quiet day is genuinely empty, not an error.
  const quiet = await ctx.request('GET', '/api/v1/reports/daily?date=2026-11-28');
  assert.equal(quiet.body.data.collected.totalPaise, 0);
  assert.deepEqual(quiet.body.data.receipts, []);
});

test('outstanding dues are aged by how long the gym has waited', async (t) => {
  const ctx = await ownerCtx(t);

  // Owed since 27 Nov; today in the test clock is 27 Nov, so 0 days.
  await sell(ctx, { code: '8150', name: 'Fresh Debt', mobile: '9840081500', startDate: '2026-11-27', payPaise: 20000 });

  const response = await ctx.request('GET', '/api/v1/reports/outstanding');
  assert.equal(response.status, 200);
  const data = response.body.data;
  assert.equal(data.totalPaise, 40000);
  assert.equal(data.count, 1);
  assert.equal(data.buckets[0].label, '0–7 days');
  assert.equal(data.buckets[0].amount_paise, 40000);

  // Three months later the same debt has aged into another bucket.
  ctx.setNow('2027-02-27T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  const later = await ctx.request('GET', '/api/v1/reports/outstanding');
  assert.equal(later.body.data.buckets[0].count, 0);
  assert.equal(later.body.data.buckets[2].label, '31–90 days');
  assert.equal(later.body.data.oldest_days, 92);
});

test('plan mix reports what actually sells', async (t) => {
  const ctx = await ownerCtx(t);
  await sell(ctx, { code: '8160', name: 'One Month', mobile: '9840081600', planId: 1, payPaise: 60000 });
  await sell(ctx, { code: '8161', name: 'One Month B', mobile: '9840081601', planId: 1, payPaise: 60000 });
  await sell(ctx, { code: '8162', name: 'One Year', mobile: '9840081602', planId: 4, payPaise: 350000 });

  const response = await ctx.request('GET', '/api/v1/reports/summary?from=2026-11-01&to=2026-11-30');
  const mix = response.body.data.plan_mix;

  assert.equal(mix.length, 2);
  assert.equal(mix[0].plan_code, '1M');
  assert.equal(mix[0].memberships, 2);
  assert.equal(mix[0].totalPaise, 120000);
  assert.equal(mix[1].plan_code, '1Y');
});

test('staff cannot read revenue reports or export data', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('staff@regym.test', STAFF_PASSWORD);

  assert.equal((await ctx.request('GET', '/api/v1/reports/summary')).status, 403);
  assert.equal((await ctx.request('GET', '/api/v1/exports/payments')).status, 403);
  assert.equal((await ctx.request('GET', '/api/v1/exports/members')).status, 403);

  // But staff may see the day's cash-up and who owes money: they take the money.
  assert.equal((await ctx.request('GET', '/api/v1/reports/daily')).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/reports/outstanding')).status, 200);
});

test('a backwards or absurd report range is refused', async (t) => {
  const ctx = await ownerCtx(t);
  const backwards = await ctx.request('GET', '/api/v1/reports/summary?from=2026-12-01&to=2026-11-01');
  assert.equal(backwards.status, 422);

  const tooWide = await ctx.request('GET', '/api/v1/reports/summary?from=2020-01-01&to=2026-12-31');
  assert.equal(tooWide.status, 422);
  assert.match(JSON.stringify(tooWide.body.error.fields), /1096/);
});

test('exports produce an Excel-friendly CSV of the whole range', async (t) => {
  const ctx = await ownerCtx(t);
  await sell(ctx, { code: '8170', name: 'Comma, Person', mobile: '9840081700', admissionPaise: 50000, payPaise: 95000 });
  await sell(ctx, { code: '8171', name: 'Quote "Person"', mobile: '9840081701', payPaise: 60000 });

  // Raw bytes: fetch's text() strips a BOM, so the assertion has to see the wire.
  const response = await ctx.request('GET', '/api/v1/exports/payments.csv?from=2026-11-01&to=2026-11-30', { raw: true });
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/csv/);
  assert.match(response.headers.get('content-disposition'), /attachment; filename="payments-2026-11-01-to-2026-11-30\.csv"/);
  assert.equal(response.headers.get('x-export-rows'), '2');

  const bytes = Buffer.from(await response.arrayBuffer());
  assert.deepEqual([...bytes.subarray(0, 3)], [0xef, 0xbb, 0xbf], 'UTF-8 BOM so Excel reads ₹ and Tamil names');

  const raw = bytes.toString('utf8').replace(/^\uFEFF/, '');
  assert.ok(raw.includes('\r\n'), 'CRLF line endings for Excel on Windows');

  const lines = raw.trimEnd().split('\r\n');
  assert.equal(lines.length, 3, 'header + two payments');
  assert.match(lines[0], /^Receipt,Paid on,Member ID,Member,/);
  assert.ok(lines.some((line) => line.includes('"Comma, Person"')), 'commas inside a cell are quoted');
  assert.ok(lines.some((line) => line.includes('"Quote ""Person"""')), 'quotes are doubled');
  assert.ok(lines.some((line) => line.includes('950.00')), 'money is exported as rupees with 2 decimals');

  // Members and subscriptions are exported too, scoped by their own dates.
  const members = await ctx.request('GET', '/api/v1/exports/members?from=2026-11-01&to=2026-11-30');
  assert.equal(members.status, 200);
  assert.equal(members.headers.get('x-export-rows'), '2');
  assert.match(String(members.body), /Member ID,Name,Mobile/);

  const subscriptions = await ctx.request('GET', '/api/v1/exports/subscriptions?from=2026-11-01&to=2026-11-30');
  assert.equal(subscriptions.status, 200);
  assert.equal(subscriptions.headers.get('x-export-rows'), '2');
  assert.match(String(subscriptions.body), /Admission \(INR\)/);
});

test('an unknown export kind is refused, and every export is audited', async (t) => {
  const ctx = await ownerCtx(t);
  const unknown = await ctx.request('GET', '/api/v1/exports/members-salaries');
  assert.equal(unknown.status, 422);

  await sell(ctx, { code: '8180', name: 'Audited', mobile: '9840081800', payPaise: 60000 });
  await ctx.request('GET', '/api/v1/exports/members?from=2026-11-01&to=2026-11-30');

  const audit = await ctx.request('GET', '/api/v1/audit?action=export.members');
  assert.equal(audit.status, 200);
  assert.ok(audit.body.data.length >= 1, 'the export is on the audit trail');
  const entry = audit.body.data[0];
  assert.equal(entry.action, 'export.members');
  assert.deepEqual(entry.after, { from: '2026-11-01', to: '2026-11-30', rows: 1 });
});

test('CSV escaping neutralises spreadsheet formulas', () => {
  assert.equal(escapeCell('=SUM(A1:A2)'), "'=SUM(A1:A2)");
  assert.equal(escapeCell('+91 98400 11001'), "'+91 98400 11001");
  assert.equal(escapeCell('-5'), "'-5");
  assert.equal(escapeCell('@mention'), "'@mention");
  assert.equal(escapeCell('plain'), 'plain');
  assert.equal(escapeCell('with, comma'), '"with, comma"');
  assert.equal(escapeCell('say "hi"'), '"say ""hi"""');
  assert.equal(escapeCell('two\nlines'), '"two\nlines"');
  assert.equal(escapeCell(null), '');
  assert.equal(escapeCell(0), '0');

  const csv = buildCsv(
    [
      { header: 'Name', key: 'name' },
      { header: 'Amount', key: 'amount', format: (row) => row.amount.toFixed(2) },
    ],
    [{ name: '=cmd', amount: 5 }],
  );
  assert.equal(csv, "\uFEFFName,Amount\r\n'=cmd,5.00\r\n");
});
