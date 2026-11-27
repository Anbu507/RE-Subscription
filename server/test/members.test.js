/**
 * Member API tests: registration, retrieval, editing, archiving, duplicate
 * detection, validation, and the derived membership view.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD } from './helpers.js';

async function ownerCtx(t) {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  return ctx;
}

async function register(ctx, overrides = {}) {
  const body = {
    member_code: '7637',
    name: 'Seralathan A',
    mobile: '9876543210',
    join_date: '2026-11-27',
    ...overrides,
  };
  return ctx.request('POST', '/api/v1/members', { body });
}

test('a new member is created with a derived "no plan" view', async (t) => {
  const ctx = await ownerCtx(t);
  const response = await register(ctx);

  assert.equal(response.status, 201);
  const view = response.body.data;
  assert.equal(view.member.member_code, '7637');
  assert.equal(view.member.name, 'Seralathan A');
  assert.equal(view.member.mobile, '9876543210');
  assert.equal(view.member.status, 'active');
  assert.equal(view.member.join_date, '2026-11-27');
  assert.equal(view.subscription, null);
  assert.equal(view.status, 'no_plan', 'no subscription yet');
  assert.equal(view.days_remaining, null);
  assert.equal(view.allowed_in, false);
  assert.equal(view.outstanding_paise, 0);
  assert.deepEqual(view.flags, { archived: false, has_dues: false, admission_paid: false });

  const row = ctx.db.prepare('SELECT * FROM members WHERE id = ?').get(view.member.id);
  assert.equal(row.created_by, ctx.ownerId, 'provenance recorded');
});

test('join_date defaults to today in Asia/Kolkata, not UTC', async (t) => {
  const ctx = await ownerCtx(t);

  // 04:30 UTC is 10:00 IST — same day.
  const morning = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7001', name: 'Morning', mobile: '9000000001' },
  });
  assert.equal(morning.body.data.member.join_date, '2026-11-27');

  // 20:00 UTC is already the 28th in India.
  ctx.setNow('2026-11-27T20:00:00.000Z');
  const late = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7002', name: 'Late', mobile: '9000000002' },
  });
  assert.equal(late.body.data.member.join_date, '2026-11-28', 'business day comes from IST');
});

test('duplicate Member IDs are refused, case-insensitively', async (t) => {
  const ctx = await ownerCtx(t);
  await register(ctx);

  const duplicate = await register(ctx, { member_code: '7637', name: 'Someone Else', mobile: '9111111111' });
  assert.equal(duplicate.status, 409);
  assert.equal(duplicate.body.error.code, 'MEMBER_CODE_TAKEN');
  assert.equal(duplicate.body.error.fields.member_code, 'Already in use.');

  const caseVariant = await register(ctx, { member_code: '7637', mobile: '9222222222' });
  assert.equal(caseVariant.status, 409, 'case does not create a second member');
});

test('a duplicate mobile is a warning, not a hard error (families share phones)', async (t) => {
  const ctx = await ownerCtx(t);
  await register(ctx);

  const second = await register(ctx, { member_code: '8001', name: 'Family Member' });
  assert.equal(second.status, 201);
  assert.ok(second.body.meta?.warnings?.length, 'warning returned');
  assert.equal(second.body.meta.warnings[0].code, 'DUPLICATE_MOBILE');
  assert.deepEqual(second.body.meta.warnings[0].member_codes, ['7637']);

  // The client can demand a hard block.
  const strict = await register(ctx, {
    member_code: '8002',
    name: 'Strict Attempt',
    mobile: '9876543210',
    strict_duplicate_check: true,
  });
  assert.equal(strict.status, 409);
  assert.equal(strict.body.error.code, 'DUPLICATE_MOBILE_WARNING');
});

test('validation reports field-level problems in the owner’s language', async (t) => {
  const ctx = await ownerCtx(t);

  const missingName = await register(ctx, { name: '' });
  assert.equal(missingName.status, 422);
  assert.match(missingName.body.error.fields.name, /Name/);

  const badMobile = await register(ctx, { mobile: '98765' });
  assert.equal(badMobile.status, 422);
  assert.match(badMobile.body.error.fields.mobile, /10-digit/);

  const badDate = await register(ctx, { join_date: '2026-02-30' });
  assert.equal(badDate.status, 422);
  assert.ok(badDate.body.error.fields.join_date);

  const unknownField = await register(ctx, { role: 'owner' });
  assert.equal(unknownField.status, 422, 'mass assignment is rejected');

  const badCode = await register(ctx, { member_code: 'abc def' });
  assert.equal(badCode.status, 422);
});

test('next-code suggests the next free number and check-code reports availability', async (t) => {
  const ctx = await ownerCtx(t);

  const initial = await ctx.request('GET', '/api/v1/members/next-code');
  assert.equal(initial.status, 200);

  await register(ctx, { member_code: '7637' });
  const next = await ctx.request('GET', '/api/v1/members/next-code');
  assert.equal(next.body.data.suggested, '7638');
  assert.equal(next.body.data.is_free, true);

  const taken = await ctx.request('GET', '/api/v1/members/check-code?code=7637');
  assert.equal(taken.body.data.available, false);
  assert.equal(taken.body.data.existing.member_code, '7637');

  const free = await ctx.request('GET', '/api/v1/members/check-code?code=9042');
  assert.equal(free.body.data.available, true);
});

test('a member can be fetched by id and unknown ids are 404', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await register(ctx);
  const id = created.body.data.member.id;

  const fetched = await ctx.request('GET', `/api/v1/members/${id}`);
  assert.equal(fetched.status, 200);
  assert.equal(fetched.body.data.member.id, id);

  const missing = await ctx.request('GET', '/api/v1/members/99999');
  assert.equal(missing.status, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');

  const invalid = await ctx.request('GET', '/api/v1/members/abc');
  assert.equal(invalid.status, 422);
});

test('editing updates profile fields but never identity', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await register(ctx);
  const id = created.body.data.member.id;

  const updated = await ctx.request('PATCH', `/api/v1/members/${id}`, {
    body: { name: 'Seralathan Alagarsamy', mobile: '9998887776', address: '12, Gandhi Street' },
  });
  assert.equal(updated.status, 200);
  assert.equal(updated.body.data.member.name, 'Seralathan Alagarsamy');
  assert.equal(updated.body.data.member.mobile, '9998887776');
  assert.equal(updated.body.data.member.address, '12, Gandhi Street');

  const codeChange = await ctx.request('PATCH', `/api/v1/members/${id}`, { body: { member_code: '1234' } });
  assert.equal(codeChange.status, 422);
  assert.equal(codeChange.body.error.code, 'IMMUTABLE_FIELD');

  const joinChange = await ctx.request('PATCH', `/api/v1/members/${id}`, { body: { join_date: '2020-01-01' } });
  assert.equal(joinChange.status, 422);
  assert.equal(joinChange.body.error.code, 'IMMUTABLE_FIELD');

  // An empty patch is a no-op, not an error.
  const noop = await ctx.request('PATCH', `/api/v1/members/${id}`, { body: {} });
  assert.equal(noop.status, 200);
  assert.equal(noop.body.data.member.name, 'Seralathan Alagarsamy');
});

test('the directory searches, filters and paginates', async (t) => {
  const ctx = await ownerCtx(t);
  await register(ctx, { member_code: '1001', name: 'Arun Kumar', mobile: '9000000011' });
  await register(ctx, { member_code: '1002', name: 'Bala Murugan', mobile: '9000000012' });
  await register(ctx, { member_code: '1003', name: 'Aruna Devi', mobile: '9000000013' });

  const byName = await ctx.request('GET', '/api/v1/members?q=arun');
  assert.equal(byName.status, 200);
  assert.equal(byName.body.data.length, 2, 'case-insensitive substring on name');

  const byCode = await ctx.request('GET', '/api/v1/members?q=1002');
  assert.equal(byCode.body.data.length, 1);
  assert.equal(byCode.body.data[0].member.member_code, '1002');

  const byMobile = await ctx.request('GET', '/api/v1/members?q=9000000013');
  assert.equal(byMobile.body.data.length, 1);

  const page1 = await ctx.request('GET', '/api/v1/members?page=1&page_size=2');
  assert.equal(page1.body.data.length, 2);
  assert.equal(page1.body.meta.total, 3);
  assert.equal(page1.body.meta.total_pages, 2);
  assert.equal(page1.body.meta.as_of, '2026-11-27');

  const page2 = await ctx.request('GET', '/api/v1/members?page=2&page_size=2');
  assert.equal(page2.body.data.length, 1);

  const sorted = await ctx.request('GET', '/api/v1/members?sort=name');
  assert.deepEqual(
    sorted.body.data.map((view) => view.member.name),
    ['Arun Kumar', 'Aruna Devi', 'Bala Murugan'],
  );

  const badSort = await ctx.request('GET', '/api/v1/members?sort=drop_table');
  assert.equal(badSort.status, 422, 'sort is an allowlist, never raw SQL');
});

test('archive hides a member from the default list but keeps the record', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await register(ctx);
  const id = created.body.data.member.id;

  const noReason = await ctx.request('POST', `/api/v1/members/${id}/archive`, { body: { reason: '' } });
  assert.equal(noReason.status, 422);

  const archived = await ctx.request('POST', `/api/v1/members/${id}/archive`, {
    body: { reason: 'shifted to Chennai' },
  });
  assert.equal(archived.status, 200);
  assert.equal(archived.body.data.member.status, 'archived');
  assert.equal(archived.body.data.flags.archived, true);
  assert.equal(archived.body.data.member.archive_reason, 'shifted to Chennai');
  assert.ok(archived.body.data.member.archived_at);

  const defaultList = await ctx.request('GET', '/api/v1/members');
  assert.equal(defaultList.body.data.length, 0, 'hidden by default');

  const archivedList = await ctx.request('GET', '/api/v1/members?status=archived');
  assert.equal(archivedList.body.data.length, 1);

  const allList = await ctx.request('GET', '/api/v1/members?status=all');
  assert.equal(allList.body.data.length, 1, 'still present for history');

  const stillThere = ctx.db.prepare('SELECT status FROM members WHERE id = ?').get(id);
  assert.equal(stillThere.status, 'archived', 'never deleted');

  const restored = await ctx.request('POST', `/api/v1/members/${id}/restore`);
  assert.equal(restored.status, 200);
  assert.equal(restored.body.data.member.status, 'active');
  assert.equal(restored.body.data.member.archive_reason, null);
});

test('gate lookup finds by exact ID, then by name or mobile', async (t) => {
  const ctx = await ownerCtx(t);
  await register(ctx, { member_code: '7637', name: 'Seralathan A', mobile: '9876543210' });
  await register(ctx, { member_code: '7638', name: 'Seralathan B', mobile: '9876543211' });

  const exact = await ctx.request('GET', '/api/v1/gate/lookup?q=7637');
  assert.equal(exact.status, 200);
  assert.equal(exact.body.data.length, 1, 'exact ID wins over fuzzy matches');
  assert.equal(exact.body.data[0].member.member_code, '7637');
  assert.equal(exact.body.data[0].status, 'no_plan');
  assert.equal(exact.body.data[0].allowed_in, false);

  const fuzzy = await ctx.request('GET', '/api/v1/gate/lookup?q=seralathan');
  assert.equal(fuzzy.body.data.length, 2);

  const none = await ctx.request('GET', '/api/v1/gate/lookup?q=nobody');
  assert.deepEqual(none.body.data, []);

  const missingQuery = await ctx.request('GET', '/api/v1/gate/lookup');
  assert.equal(missingQuery.status, 422);
});

test('the member view derives status, days remaining and dues from subscription rows', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await register(ctx, { member_code: '5001', name: 'Has Plan', mobile: '9000000501' });
  const id = created.body.data.member.id;

  // Phase 4 will create these through the API; here we insert them directly to
  // prove the read model computes status rather than trusting a stored flag.
  const now = '2026-11-27T05:00:00.000Z';
  ctx.db
    .prepare(
      `INSERT INTO subscriptions
         (member_id, plan_id, plan_code, plan_name, duration_months, duration_days,
          start_date, end_date, price_paise, discount_paise, admission_fee_paise, source, created_at, created_by)
       VALUES (?, 1, '1M', '1 Month', 1, 0, '2026-11-27', '2026-12-27', 60000, 0, 50000, 'new', ?, ?)`,
    )
    .run(id, now, ctx.ownerId);

  const view = await ctx.request('GET', `/api/v1/members/${id}`);
  assert.equal(view.body.data.subscription.plan_code, '1M');
  assert.equal(view.body.data.subscription.total_paise, 110000);
  assert.equal(view.body.data.subscription.end_date, '2026-12-27');
  assert.equal(view.body.data.status, 'active');
  assert.equal(view.body.data.days_remaining, 30);
  assert.equal(view.body.data.allowed_in, true);
  assert.equal(view.body.data.flags.admission_paid, true);
  assert.equal(view.body.data.outstanding_paise, 110000, 'unpaid until a payment is recorded');

  // Part payment, then full payment, through raw rows.
  const subscriptionId = view.body.data.subscription.id;
  ctx.db
    .prepare(
      `INSERT INTO payments (receipt_no, member_id, subscription_id, amount_paise, method, paid_on, created_at, created_by)
       VALUES ('RE-2026-0001', ?, ?, 60000, 'cash', '2026-11-27', ?, ?)`,
    )
    .run(id, subscriptionId, now, ctx.ownerId);

  const partial = await ctx.request('GET', `/api/v1/members/${id}`);
  assert.equal(partial.body.data.subscription.paid_paise, 60000);
  assert.equal(partial.body.data.subscription.balance_paise, 50000);
  assert.equal(partial.body.data.outstanding_paise, 50000);
  assert.equal(partial.body.data.flags.has_dues, true);

  // Time travel: two days before expiry the card must be orange.
  // Re-login because the session also ages — a real client would simply still be
  // signed in; here the whole world moved two months forward.
  ctx.setNow('2026-12-25T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  const expiring = await ctx.request('GET', `/api/v1/members/${id}`);
  assert.equal(expiring.body.data.status, 'expiring');
  assert.equal(expiring.body.data.days_remaining, 2);

  // And red the day after expiry.
  ctx.setNow('2026-12-28T05:00:00.000Z');
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
  const expired = await ctx.request('GET', `/api/v1/members/${id}`);
  assert.equal(expired.body.data.status, 'expired');
  assert.equal(expired.body.data.days_remaining, -1);
  assert.equal(expired.body.data.allowed_in, false);
});
