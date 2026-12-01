/**
 * Dashboard contract tests.
 *
 * The point of these: every number must be traceable to a row, and anything that
 * cannot exist yet must be reported as unavailable rather than as a confident
 * zero. That distinction is what stops the dashboard from lying in Phase 2.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD } from './helpers.js';

async function dashboard(ctx) {
  const response = await ctx.request('GET', '/api/v1/dashboard/summary');
  assert.equal(response.status, 200, JSON.stringify(response.body));
  return response.body.data;
}

async function addMember(ctx, code, name, joinDate, mobile) {
  const response = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: code, name, join_date: joinDate, mobile },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data.member;
}

test('the dashboard requires authentication', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await ctx.request('GET', '/api/v1/dashboard/summary');
  assert.equal(response.status, 401);
  assert.equal(response.body.error.code, 'UNAUTHENTICATED');
});

test('an empty gym reports zero members and unavailable money features', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const data = await dashboard(ctx);

  assert.equal(data.as_of, '2026-11-27');
  assert.equal(data.timezone, 'Asia/Kolkata');
  assert.deepEqual(
    {
      total: data.members.total,
      active: data.members.active,
      inactive: data.members.inactive,
      archived: data.members.archived,
      no_plan: data.members.no_plan,
    },
    { total: 0, active: 0, inactive: 0, archived: 0, no_plan: 0 },
  );

  // Phase 4 makes subscriptions and payments real; reports remain unavailable.
  assert.equal(data.subscriptions.available, true);
  assert.equal(data.payments.available, true);
  assert.equal(data.reports.available, false);
  assert.match(data.reports.reason, /Phase 5/);

  // Nothing has been sold or collected yet, so every money figure is a real zero.
  assert.deepEqual(
    {
      collected_today: data.money.collected_today_paise,
      collected_month: data.money.collected_this_month_paise,
      pending: data.money.pending_paise,
      billed_month: data.money.billed_this_month_paise,
    },
    { collected_today: 0, collected_month: 0, pending: 0, billed_month: 0 },
  );
});

test('money figures separate cash received from value billed', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const created = await ctx.request('POST', '/api/v1/members', {
    body: {
      member_code: '7801',
      name: 'Cash Test',
      mobile: '9840078001',
      join_date: '2026-11-27',
      subscription: {
        plan_id: 1,
        start_date: '2026-11-27',
        admission_fee_paise: 50000,
        payment: { amount_paise: 60000, method: 'cash', client_ref: 'dash-ref-0001' },
      },
    },
  });
  assert.equal(created.status, 201, JSON.stringify(created.body));

  const data = await dashboard(ctx);
  assert.equal(data.money.billed_today_paise, 110000, 'sold: ₹600 plan + ₹500 admission');
  assert.equal(data.money.collected_today_paise, 60000, 'collected: only the part that was paid');
  assert.equal(data.money.pending_paise, 50000, 'the rest is outstanding');
  assert.equal(data.money.pending_count, 1);
  assert.equal(data.money.admission_this_month_paise, 50000);
  assert.equal(data.money.new_memberships_this_month, 1);
  assert.equal(data.money.renewals_this_month, 0);

  // The dues list and the expiring list come from the same rows.
  assert.equal(data.lists.dues.length, 1);
  assert.equal(data.lists.dues[0].member_code, '7801');
  assert.ok(Array.isArray(data.lists.expiring));
});

test('member counts come from the database, including archived members', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const first = await addMember(ctx, '1001', 'Arun Kumar', '2026-11-27', '9000000001');
  await addMember(ctx, '1002', 'Bala Murugan', '2026-11-27', '9000000002');
  await addMember(ctx, '1003', 'Chitra Devi', '2026-10-15', '9000000003');

  let data = await dashboard(ctx);
  assert.equal(data.members.total, 3, 'registered members');
  assert.equal(data.members.archived, 0);
  assert.equal(data.members.no_plan, 3, 'nobody has a subscription yet');
  assert.equal(data.members.active, 0, 'no plan is not active');
  assert.equal(data.members.inactive, 3);

  await ctx.request('POST', `/api/v1/members/${first.id}/archive`, { body: { reason: 'left town' } });

  data = await dashboard(ctx);
  assert.equal(data.members.total, 2, 'archived members leave the active register');
  assert.equal(data.members.archived, 1);
  assert.equal(data.members.no_plan, 2);
});

test('registration statistics use business days and fill empty months with zero', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  await addMember(ctx, '2001', 'Today One', '2026-11-27', '9000000011');
  await addMember(ctx, '2002', 'Today Two', '2026-11-27', '9000000012');
  await addMember(ctx, '2003', 'Yesterday', '2026-11-26', '9000000013');
  await addMember(ctx, '2004', 'Last Month', '2026-10-05', '9000000014');
  await addMember(ctx, '2005', 'Long Ago', '2026-03-01', '9000000015');

  const data = await dashboard(ctx);
  assert.equal(data.registrations.today, 2);
  assert.equal(data.registrations.last_7_days, 3);
  assert.equal(data.registrations.this_month, 3);

  assert.equal(data.registrations.by_month.length, 6, 'six-month history');
  assert.deepEqual(
    data.registrations.by_month.map((entry) => [entry.month, entry.count]),
    [
      ['2026-06', 0],
      ['2026-07', 0],
      ['2026-08', 0],
      ['2026-09', 0],
      ['2026-10', 1],
      ['2026-11', 3],
    ],
  );
  assert.equal(data.registrations.by_month.at(-1).label, 'Nov');
});

test('a real subscription moves a member from inactive to active, then expiring, then expired', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const member = await addMember(ctx, '3001', 'Has Plan', '2026-11-27', '9000000021');

  const now = '2026-11-27T05:00:00.000Z';
  ctx.db
    .prepare(
      `INSERT INTO subscriptions
         (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
          start_date, end_date, price_paise, discount_paise, admission_fee_paise, source, created_at, created_by)
       VALUES (?, 1, '1M', '1 Month', 1, 0, '2026-11-27', '2026-12-27', 60000, 0, 50000, 'new', ?, ?)`,
    )
    .run(member.id, now, ctx.ownerId);

  let data = await dashboard(ctx);
  assert.equal(data.members.active, 1, 'valid until 27 Dec');
  assert.equal(data.members.inactive, 0);
  assert.equal(data.members.no_plan, 0);
  assert.equal(data.members.expired, 0);

  // The session ages with the clock; a real counter would simply still be signed in.
  ctx.setNow('2026-12-25T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  data = await dashboard(ctx);
  assert.equal(data.members.active, 1, 'expiring members are still active');
  assert.equal(data.members.expiring, 1);
  assert.equal(data.members.active_not_expiring, 0, 'the stricter bucket excludes them');

  ctx.setNow('2027-01-05T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  data = await dashboard(ctx);
  assert.equal(data.members.active, 0, 'the membership lapsed');
  assert.equal(data.members.expired, 1);
  assert.equal(data.members.inactive, 1);
});

test('recent members are the newest registrations, capped and active-only', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const codes = ['4001', '4002', '4003', '4004', '4005', '4006'];
  let index = 0;
  for (const code of codes) {
    const day = String(20 + index).padStart(2, '0');
    await addMember(ctx, code, `Member ${code}`, `2026-11-${day}`, `90000000${index}0`);
    index += 1;
  }
  const archived = await addMember(ctx, '4007', 'Archived Person', '2026-11-21', '9000000099');
  await ctx.request('POST', `/api/v1/members/${archived.id}/archive`, { body: { reason: 'duplicate' } });

  const data = await dashboard(ctx);
  assert.equal(data.recent_members.length, 5, 'capped at five');
  assert.deepEqual(
    data.recent_members.map((entry) => entry.member_code),
    ['4006', '4005', '4004', '4003', '4002'],
    'newest first, archived excluded',
  );
  assert.ok(data.recent_members.every((entry) => entry.name && entry.join_date));
});

test('staff can read the counter dashboard, including dues they must collect', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  await ctx.request('POST', '/api/v1/members', {
    body: {
      member_code: '7810',
      name: 'Staff View',
      mobile: '9840078010',
      join_date: '2026-11-27',
      subscription: {
        plan_id: 1,
        start_date: '2026-11-27',
        admission_fee_paise: 0,
        payment: { amount_paise: 20000, method: 'cash' },
      },
    },
  });
  ctx.logoutLocal();

  await ctx.login('staff@regym.test', 'staff-passphrase-1');
  const data = await dashboard(ctx);
  assert.equal(data.members.total, 1);
  assert.equal(data.money.pending_paise, 40000, 'staff must see what to collect');
  assert.equal(data.lists.dues.length, 1);
  assert.equal(data.reports.available, false, 'reports stay owner-only/Phase 5');
});
