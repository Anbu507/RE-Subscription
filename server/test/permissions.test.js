/**
 * Authorisation tests: the server must refuse what the UI hides.
 *
 * Staff is a real role with a real workflow, so the tests cover both directions —
 * what staff can do and what only the owner can do.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD, STAFF_PASSWORD } from './helpers.js';

async function asOwner(ctx) {
  await ctx.login('owner@regym.test', OWNER_PASSWORD);
}

async function asStaff(ctx) {
  await ctx.login('staff@regym.test', STAFF_PASSWORD);
}

async function seedMember(ctx, code = '7637', mobile = '9876543210') {
  const response = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: code, name: 'Seralathan A', mobile },
  });
  assert.equal(response.status, 201, JSON.stringify(response.body));
  return response.body.data.member;
}

test('staff can do the counter workflow', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asStaff(ctx);

  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '8001', name: 'Walk In', mobile: '9000000001' },
  });
  assert.equal(created.status, 201);

  assert.equal((await ctx.request('GET', '/api/v1/members')).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/members/8001'.replace('8001', String(created.body.data.member.id)))).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/gate/lookup?q=8001')).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/plans')).status, 200);
});

test('staff cannot archive or restore members', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await asOwner(ctx);
  const member = await seedMember(ctx);
  ctx.logoutLocal();

  await asStaff(ctx);
  const archived = await ctx.request('POST', `/api/v1/members/${member.id}/archive`, {
    body: { reason: 'left the city' },
  });
  assert.equal(archived.status, 403);
  assert.equal(archived.body.error.code, 'FORBIDDEN');

  const restored = await ctx.request('POST', `/api/v1/members/${member.id}/restore`);
  assert.equal(restored.status, 403);

  // Prove nothing changed.
  const row = ctx.db.prepare('SELECT status FROM members WHERE id = ?').get(member.id);
  assert.equal(row.status, 'active');
});

test('staff cannot read the audit trail or manage users', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asStaff(ctx);

  const audit = await ctx.request('GET', '/api/v1/audit');
  assert.equal(audit.status, 403);

  const users = await ctx.request('GET', '/api/v1/users');
  assert.equal(users.status, 403);

  const createUser = await ctx.request('POST', '/api/v1/users', {
    body: { email: 'sneaky@regym.test', name: 'Sneaky', role: 'owner', password: 'another-long-password' },
  });
  assert.equal(createUser.status, 403);
});

test('staff can read settings but cannot change them', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asStaff(ctx);

  const read = await ctx.request('GET', '/api/v1/settings');
  assert.equal(read.status, 200);
  assert.equal(read.body.data.gym.name, 'RE GYM');

  const write = await ctx.request('PATCH', '/api/v1/settings', {
    body: { 'billing.admission_fee_paise': 0 },
  });
  assert.equal(write.status, 403);

  const value = ctx.db.prepare("SELECT value FROM settings WHERE key = 'billing.admission_fee_paise'").get().value;
  assert.equal(value, '50000', 'the admission fee was not changed');
});

test('a client cannot grant itself a role through the request', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asStaff(ctx);

  // Try to smuggle owner role via body and headers; capability checks ignore both.
  const response = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '8100', name: 'Escalation Attempt', mobile: '9000000100', role: 'owner' },
    headers: { 'x-role': 'owner', 'x-user-role': 'owner' },
  });
  assert.equal(response.status, 422, 'unknown field rejected outright');
  assert.equal(response.body.error.code, 'VALIDATION_FAILED');

  const archive = await ctx.request('POST', '/api/v1/members/1/archive', {
    body: { reason: 'test' },
    headers: { 'x-role': 'owner' },
  });
  assert.equal(archive.status, 403, 'headers cannot escalate privileges');
});

test('the owner can do everything staff can, plus administration', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asOwner(ctx);

  const member = await seedMember(ctx, '8200', '9000000200');

  assert.equal((await ctx.request('POST', `/api/v1/members/${member.id}/archive`, { body: { reason: 'left' } })).status, 200);
  assert.equal((await ctx.request('POST', `/api/v1/members/${member.id}/restore`)).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/audit')).status, 200);
  assert.equal((await ctx.request('GET', '/api/v1/users')).status, 200);
  assert.equal(
    (await ctx.request('PATCH', '/api/v1/settings', { body: { 'membership.expiring_window_days': 10 } })).status,
    200,
  );
});

test('the last owner cannot be demoted or disabled', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());
  await asOwner(ctx);

  const self = await ctx.request('PATCH', `/api/v1/users/${ctx.ownerId}`, { body: { role: 'staff' } });
  assert.equal(self.status, 403);
  assert.match(self.body.error.message, /your own role/i);

  const disableSelf = await ctx.request('PATCH', `/api/v1/users/${ctx.ownerId}`, { body: { is_active: false } });
  assert.equal(disableSelf.status, 403);

  // A second owner may demote the first; a user can never demote themselves.
  const second = await ctx.request('POST', '/api/v1/users', {
    body: { email: 'owner2@regym.test', name: 'Second Owner', role: 'owner', password: 'second-owner-pass' },
  });
  assert.equal(second.status, 201);

  ctx.logoutLocal();
  await ctx.login('owner2@regym.test', 'second-owner-pass');
  const demoteFirst = await ctx.request('PATCH', `/api/v1/users/${ctx.ownerId}`, { body: { role: 'staff' } });
  assert.equal(demoteFirst.status, 200, 'allowed while another active owner exists');
  assert.equal(demoteFirst.body.data.role, 'staff');

  // And with only one active owner left, that owner cannot demote themselves.
  const selfDemote = await ctx.request('PATCH', `/api/v1/users/${second.body.data.id}`, { body: { role: 'staff' } });
  assert.equal(selfDemote.status, 403);
});

test('deactivating a staff account revokes their sessions immediately', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await asStaff(ctx);
  const staffCookie = ctx.cookie;
  ctx.logoutLocal();

  await asOwner(ctx);
  const deactivate = await ctx.request('PATCH', `/api/v1/users/${ctx.staffId}`, { body: { is_active: false } });
  assert.equal(deactivate.status, 200);

  const replay = await ctx.request('GET', '/api/v1/auth/me', { cookie: staffCookie });
  assert.equal(replay.status, 401, 'session is gone the moment the account is disabled');

  const login = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'staff@regym.test', password: STAFF_PASSWORD },
  });
  assert.equal(login.status, 403);
  assert.equal(login.body.error.code, 'ACCOUNT_DISABLED');
});
