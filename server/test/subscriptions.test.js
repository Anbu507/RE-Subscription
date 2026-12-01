/**
 * Phase 4 contract tests: subscriptions, renewals, payments, receipts, dues.
 *
 * These encode the owner's rules, so if one fails a real-world behaviour changed —
 * not just an implementation detail.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD, STAFF_PASSWORD } from './helpers.js';

async function ownerCtx(t) {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  return ctx;
}

/** Register a member with a first membership, as the counter would. */
async function registerWithPlan(ctx, overrides = {}) {
  const body = {
    member_code: '7637',
    name: 'Arun Kumar',
    mobile: '9840011001',
    join_date: '2026-11-27',
    subscription: {
      plan_id: 1, // 1M, ₹600
      start_date: '2026-11-27',
      admission_fee_paise: 50000,
      payment: { amount_paise: 110000, method: 'cash' },
    },
    ...overrides,
  };
  const response = await ctx.request('POST', '/api/v1/members', { body });
  return response;
}

test('registration with a first membership is one atomic operation', async (t) => {
  const ctx = await ownerCtx(t);
  const response = await registerWithPlan(ctx);

  assert.equal(response.status, 201, JSON.stringify(response.body));
  const membership = response.body.membership;
  assert.ok(membership, 'registration returns the membership it created');

  const subscription = membership.subscription;
  assert.equal(subscription.plan_code, '1M');
  assert.equal(subscription.start_date, '2026-11-27');
  assert.equal(subscription.end_date, '2026-12-27', 'calendar month, inclusive end');
  assert.equal(subscription.price_paise, 60000);
  assert.equal(subscription.admission_fee_paise, 50000);
  assert.equal(subscription.total_paise, 110000);
  assert.equal(subscription.paid_paise, 110000);
  assert.equal(subscription.balance_paise, 0);
  assert.equal(subscription.settlement, 'paid');
  assert.equal(subscription.source, 'new');
  assert.equal(subscription.status, 'active');

  const receipt = membership.receipt;
  assert.match(receipt.receipt_no, /^RE-\d{4}-0001$/);
  assert.match(receipt.text, /Arun Kumar/);
  assert.match(receipt.text, /1 Month/);
  assert.match(receipt.text, /Paid: ₹1,100 by cash/);
  assert.match(receipt.wa_me_url, /^https:\/\/wa\.me\/919840011001\?text=/);

  // The member now reads as active at the gate.
  const profile = await ctx.request('GET', `/api/v1/members/${response.body.data.member.id}`);
  assert.equal(profile.body.data.status, 'active');
  assert.equal(profile.body.data.days_remaining, 30);
  assert.equal(profile.body.data.subscriptions.length, 1);
  assert.equal(profile.body.data.payments.length, 1);
  assert.equal(profile.body.data.summary.outstanding_paise, 0);
  assert.equal(profile.body.data.summary.admission_paid, true);
});

test('a registration whose payment fails leaves no member behind', async (t) => {
  const ctx = await ownerCtx(t);
  const response = await registerWithPlan(ctx, {
    member_code: '7638',
    mobile: '9840011002',
    subscription: {
      plan_id: 1,
      start_date: '2026-11-27',
      admission_fee_paise: 50000,
      payment: { amount_paise: 999999, method: 'cash' }, // more than the period costs
    },
  });

  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'PAYMENT_EXCEEDS_BALANCE');

  const list = await ctx.request('GET', '/api/v1/members');
  assert.equal(list.body.meta.total, 0, 'the member insert rolled back with the payment');
});

test('renewing an active member starts the day after the current expiry', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx);
  const memberId = created.body.data.member.id;

  const defaults = await ctx.request('GET', `/api/v1/members/${memberId}/renewal-defaults`);
  assert.equal(defaults.status, 200);
  assert.equal(defaults.body.data.suggested_start_date, '2026-12-28');
  assert.equal(defaults.body.data.date_rule, 'day_after_expiry');
  assert.equal(defaults.body.data.admission_already_charged, true);
  assert.equal(defaults.body.data.admission_fee_paise, 0, 'never charged twice');
  assert.ok(defaults.body.data.plans.length >= 4);

  const renewed = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: {
      plan_id: 2, // 3M, ₹1,500
      payment: { amount_paise: 150000, method: 'upi', client_ref: 'renew-ref-0001' },
    },
  });

  assert.equal(renewed.status, 201, JSON.stringify(renewed.body));
  const subscription = renewed.body.data.subscription;
  assert.equal(subscription.start_date, '2026-12-28');
  assert.equal(subscription.end_date, '2027-03-28');
  assert.equal(subscription.source, 'renewal');
  assert.equal(subscription.previous_subscription_id, created.body.membership.subscription.id);
  assert.equal(subscription.admission_fee_paise, 0);
  assert.equal(subscription.total_paise, 150000);

  // The first period is untouched and still visible.
  const profile = await ctx.request('GET', `/api/v1/members/${memberId}`);
  assert.equal(profile.body.data.subscriptions.length, 2);
  const periods = profile.body.data.subscriptions.map((row) => [row.start_date, row.end_date, row.total_paise]);
  assert.deepEqual(periods, [
    ['2026-12-28', '2027-03-28', 150000],
    ['2026-11-27', '2026-12-27', 110000],
  ]);
  assert.equal(profile.body.data.status, 'active', 'the latest period governs standing');
});

test('renewing a lapsed member starts today instead of back-filling', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx);
  const memberId = created.body.data.member.id;

  // Two months later the membership has lapsed.
  ctx.setNow('2027-02-15T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);

  const defaults = await ctx.request('GET', `/api/v1/members/${memberId}/renewal-defaults`);
  assert.equal(defaults.body.data.suggested_start_date, '2027-02-15');
  assert.equal(defaults.body.data.date_rule, 'today_when_expired');

  const renewed = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, payment: { amount_paise: 60000, method: 'cash' } },
  });
  assert.equal(renewed.body.data.subscription.start_date, '2027-02-15');
  assert.equal(renewed.body.data.subscription.end_date, '2027-03-15');
});

test('overlapping periods are refused unless the owner overrides with a reason', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx);
  const memberId = created.body.data.member.id;

  const overlap = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-01' },
  });
  assert.equal(overlap.status, 409);
  assert.equal(overlap.body.error.code, 'PERIOD_OVERLAP');
  assert.equal(overlap.body.error.details.can_override, true);

  // Override without a reason is not an override.
  const noReason = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-01', override: { allow_overlap: true } },
  });
  assert.equal(noReason.status, 422);

  const allowed = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: {
      plan_id: 1,
      start_date: '2026-12-01',
      override: { allow_overlap: true, reason: 'counter error, owner approved' },
    },
  });
  assert.equal(allowed.status, 201);

  const audit = await ctx.request('GET', `/api/v1/audit?entity=member&entity_id=${memberId}`);
  assert.ok(audit.body.data.length >= 1);
});

test('staff cannot override an overlap, cancel a period, or void a payment', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  const created = await registerWithPlan(ctx);
  const memberId = created.body.data.member.id;
  const subscriptionId = created.body.membership.subscription.id;
  const paymentId = created.body.membership.payment.id;
  ctx.logoutLocal();

  await ctx.login('staff@regym.test', STAFF_PASSWORD);

  // Staff CAN take money and add memberships.
  const renewed = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-28', payment: { amount_paise: 60000, method: 'cash' } },
  });
  assert.equal(renewed.status, 201, 'staff can renew');

  // But not the destructive operations.
  assert.equal(
    (await ctx.request('POST', `/api/v1/subscriptions/${subscriptionId}/cancel`, { body: { reason: 'test' } })).status,
    403,
  );
  assert.equal(
    (await ctx.request('POST', `/api/v1/payments/${paymentId}/void`, { body: { reason: 'test' } })).status,
    403,
  );
});

test('a custom period with months plus days is stored with its real dates', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7700', mobile: '9840077000' });
  const memberId = created.body.data.member.id;

  const custom = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: {
      custom: { label: '1 month + 10 days', price_paise: 70000, duration_months: 1, duration_days: 10 },
      start_date: '2026-12-28',
    },
  });

  assert.equal(custom.status, 201, JSON.stringify(custom.body));
  assert.equal(custom.body.data.subscription.plan_code, 'CUSTOM');
  assert.equal(custom.body.data.subscription.plan_name, '1 month + 10 days');
  assert.equal(custom.body.data.subscription.start_date, '2026-12-28');
  assert.equal(custom.body.data.subscription.end_date, '2027-02-07', '28 Dec + 1 month = 28 Jan, then + 10 days');
  assert.equal(custom.body.data.subscription.total_paise, 70000);
});

test('part payments show a balance that settles exactly', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7710', mobile: '9840077100' });
  const memberId = created.body.data.member.id;
  const subscriptionId = created.body.membership.subscription.id;

  // Give it a bigger period so there is room to owe money.
  const big = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 3, start_date: '2026-12-28', payment: { amount_paise: 100000, method: 'cash' } },
  });
  assert.equal(big.status, 201);
  const bigId = big.body.data.subscription.id;
  assert.equal(big.body.data.subscription.total_paise, 200000);
  assert.equal(big.body.data.subscription.balance_paise, 100000);
  assert.equal(big.body.data.subscription.settlement, 'partial');

  const second = await ctx.request('POST', '/api/v1/payments', {
    body: { member_id: memberId, subscription_id: bigId, amount_paise: 100000, method: 'upi' },
  });
  assert.equal(second.status, 201);
  assert.equal(second.body.data.receipt.breakdown.balance_paise, 0);

  const profile = await ctx.request('GET', `/api/v1/members/${memberId}`);
  assert.equal(profile.body.data.summary.outstanding_paise, 0);
  assert.equal(profile.body.data.payments.length, 3);

  void subscriptionId;
});

test('a payment above the outstanding balance is refused with the remaining amount', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7720', mobile: '9840077200' });
  const memberId = created.body.data.member.id;
  const subscriptionId = created.body.membership.subscription.id;

  const response = await ctx.request('POST', '/api/v1/payments', {
    body: { member_id: memberId, subscription_id: subscriptionId, amount_paise: 100, method: 'cash' },
  });
  assert.equal(response.status, 422);
  assert.equal(response.body.error.code, 'PAYMENT_EXCEEDS_BALANCE');
  assert.equal(response.body.error.details.remaining_paise, 0);
});

test('voiding a payment restores the balance without deleting the receipt', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7730', mobile: '9840077300' });
  const memberId = created.body.data.member.id;
  const paymentId = created.body.membership.payment.id;

  const voided = await ctx.request('POST', `/api/v1/payments/${paymentId}/void`, {
    body: { reason: 'entered twice' },
  });
  assert.equal(voided.status, 200);
  assert.ok(voided.body.data.payment.voided_at);
  assert.equal(voided.body.data.receipt.voided, true);
  assert.match(voided.body.data.receipt.text, /VOIDED/);

  const profile = await ctx.request('GET', `/api/v1/members/${memberId}`);
  assert.equal(profile.body.data.summary.outstanding_paise, 110000, 'the money is owed again');
  assert.equal(profile.body.data.payments[0].void_reason, 'entered twice');
  assert.equal(profile.body.data.payments[0].receipt_no, created.body.membership.payment.receipt_no, 'number kept');
});

test('receipt numbers are sequential and never reused', async (t) => {
  const ctx = await ownerCtx(t);
  const first = await registerWithPlan(ctx, { member_code: '7740', mobile: '9840077400' });
  const second = await registerWithPlan(ctx, { member_code: '7741', mobile: '9840077401' });

  const firstNo = first.body.membership.payment.receipt_no;
  const secondNo = second.body.membership.payment.receipt_no;
  assert.match(firstNo, /-0001$/);
  assert.match(secondNo, /-0002$/);

  // The receipt is retrievable and printable as plain text.
  const receipt = await ctx.request('GET', `/api/v1/payments/${first.body.membership.payment.id}/receipt?format=text`);
  assert.equal(receipt.status, 200);
  assert.match(String(receipt.body), /Receipt RE-\d{4}-0001/);
});

test('a retried payment with the same client reference does not take the money twice', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7750', mobile: '9840077500' });
  const memberId = created.body.data.member.id;
  const subscriptionId = created.body.membership.subscription.id;

  // A fresh period to pay against.
  const renewed = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-28' },
  });
  const newId = renewed.body.data.subscription.id;

  const body = {
    member_id: memberId,
    subscription_id: newId,
    amount_paise: 60000,
    method: 'cash',
    client_ref: 'retry-ref-1234',
  };
  const first = await ctx.request('POST', '/api/v1/payments', { body });
  assert.equal(first.status, 201);

  const replay = await ctx.request('POST', '/api/v1/payments', { body });
  assert.equal(replay.status, 200);
  assert.equal(replay.body.meta.replayed, true);
  assert.equal(replay.body.data.payment.id, first.body.data.payment.id);

  const profile = await ctx.request('GET', `/api/v1/members/${memberId}`);
  const renewalPayments = profile.body.data.payments.filter((payment) => payment.amount_paise === 60000);
  assert.equal(renewalPayments.length, 1, 'the renewal was paid once, not twice');
  void subscriptionId;
});

test('the renewal queue groups expiring and expired memberships', async (t) => {
  const ctx = await ownerCtx(t);
  // Expiring in a few days: 1M started 25 days ago.
  await registerWithPlan(ctx, {
    member_code: '7760',
    mobile: '9840077600',
    join_date: '2026-11-02',
    subscription: { plan_id: 1, start_date: '2026-11-02', admission_fee_paise: 0, payment: { amount_paise: 60000, method: 'cash' } },
  });
  // Long expired: 1M started 70 days ago.
  await registerWithPlan(ctx, {
    member_code: '7761',
    mobile: '9840077601',
    join_date: '2026-09-18',
    subscription: { plan_id: 1, start_date: '2026-09-18', admission_fee_paise: 0, payment: { amount_paise: 60000, method: 'cash' } },
  });
  // Healthy: 1Y started today.
  await registerWithPlan(ctx, {
    member_code: '7762',
    mobile: '9840077602',
    subscription: { plan_id: 4, start_date: '2026-11-27', admission_fee_paise: 0, payment: { amount_paise: 350000, method: 'upi' } },
  });

  const queue = await ctx.request('GET', '/api/v1/renewals/queue');
  assert.equal(queue.status, 200);
  const data = queue.body.data;
  assert.equal(data.counts.expiring, 1, '7760 expires on 2 Dec');
  assert.equal(data.counts.expired, 1, '7761 lapsed');
  assert.equal(data.expiring[0].member_code, '7760');
  assert.equal(data.expired[0].member_code, '7761');
  assert.ok(data.expiring[0].days_remaining >= 0 && data.expiring[0].days_remaining <= 7);
  assert.ok(data.expired[0].days_remaining < 0);
});

test('cancelling a period keeps the money and the history', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7770', mobile: '9840077700' });
  const memberId = created.body.data.member.id;
  const subscriptionId = created.body.membership.subscription.id;

  const cancelled = await ctx.request('POST', `/api/v1/subscriptions/${subscriptionId}/cancel`, {
    body: { reason: 'member left mid-term' },
  });
  assert.equal(cancelled.status, 200);
  assert.equal(cancelled.body.data.status, 'cancelled');

  const profile = await ctx.request('GET', `/api/v1/members/${memberId}`);
  assert.equal(profile.body.data.subscriptions[0].cancelled_at !== null, true);
  assert.equal(profile.body.data.payments.length, 1, 'the payment is still recorded');
  assert.equal(profile.body.data.status, 'no_plan', 'no current period remains');
});

test('an archived member cannot be given a membership or make a payment', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7780', mobile: '9840077800' });
  const memberId = created.body.data.member.id;

  await ctx.request('POST', `/api/v1/members/${memberId}/archive`, { body: { reason: 'left' } });

  const renewal = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-28' },
  });
  assert.equal(renewal.status, 409);
  assert.equal(renewal.body.error.code, 'MEMBER_ARCHIVED');

  const payment = await ctx.request('POST', '/api/v1/payments', {
    body: { member_id: memberId, amount_paise: 1000, method: 'cash' },
  });
  assert.equal(payment.status, 409);
  assert.equal(payment.body.error.code, 'MEMBER_ARCHIVED');
});

test('the admission fee cannot be charged twice', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await registerWithPlan(ctx, { member_code: '7790', mobile: '9840077900' });
  const memberId = created.body.data.member.id;

  const second = await ctx.request('POST', `/api/v1/members/${memberId}/subscriptions`, {
    body: { plan_id: 1, start_date: '2026-12-28', admission_fee_paise: 50000 },
  });
  assert.equal(second.status, 409);
  assert.equal(second.body.error.code, 'ADMISSION_ALREADY_CHARGED');
});

test('daily cash-up separates payment methods', async (t) => {
  const ctx = await ownerCtx(t);
  await registerWithPlan(ctx, {
    member_code: '7800',
    mobile: '9840078000',
    subscription: { plan_id: 1, start_date: '2026-11-27', admission_fee_paise: 0, payment: { amount_paise: 60000, method: 'cash' } },
  });
  await registerWithPlan(ctx, {
    member_code: '7801',
    mobile: '9840078001',
    subscription: { plan_id: 1, start_date: '2026-11-27', admission_fee_paise: 0, payment: { amount_paise: 60000, method: 'upi' } },
  });

  const daily = await ctx.request('GET', '/api/v1/payments/daily');
  assert.equal(daily.status, 200);
  assert.equal(daily.body.data.total_paise, 120000);
  assert.equal(daily.body.data.count, 2);
  const methods = Object.fromEntries(daily.body.data.by_method.map((row) => [row.method, row.amount_paise]));
  assert.deepEqual(methods, { cash: 60000, upi: 60000 });
});
