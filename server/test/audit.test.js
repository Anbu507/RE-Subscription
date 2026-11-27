/**
 * Audit trail tests: every important operation leaves a row, the row is
 * attributable, and nothing can rewrite it.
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

function auditRows(ctx, where = '1=1', params = []) {
  return ctx.db
    .prepare(`SELECT * FROM audit_log WHERE ${where} ORDER BY id ASC`)
    .all(...params);
}

test('creating a member writes an attributable audit row', async (t) => {
  const ctx = await ownerCtx(t);

  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'Seralathan A', mobile: '9876543210' },
  });
  assert.equal(created.status, 201);
  const memberId = created.body.data.member.id;

  const rows = auditRows(ctx, 'action = ?', ['member.create']);
  assert.equal(rows.length, 1);

  const row = rows[0];
  assert.equal(row.entity, 'member');
  assert.equal(row.entity_id, String(memberId));
  assert.equal(row.user_id, ctx.ownerId);
  assert.match(row.actor_label, /^owner: Gym Owner <owner@regym\.test>$/);
  assert.ok(row.at, 'timestamp recorded');
  assert.ok(!Number.isNaN(Date.parse(row.at)), 'timestamp is a real instant');

  const after = JSON.parse(row.after_json);
  assert.equal(after.member_code, '7637');
  assert.equal(after.mobile, '9876543210');
  assert.equal(row.before_json, null, 'creation has no before state');
});

test('editing records only what changed, with before and after', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'Old Name', mobile: '9876543210' },
  });
  const id = created.body.data.member.id;

  await ctx.request('PATCH', `/api/v1/members/${id}`, { body: { name: 'New Name' } });

  const row = auditRows(ctx, 'action = ?', ['member.update'])[0];
  assert.deepEqual(JSON.parse(row.before_json), { name: 'Old Name' });
  assert.deepEqual(JSON.parse(row.after_json), { name: 'New Name' });
});

test('archiving and restoring are both audited with the reason', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'Leaver', mobile: '9876543210' },
  });
  const id = created.body.data.member.id;

  await ctx.request('POST', `/api/v1/members/${id}/archive`, { body: { reason: 'shifted to Chennai' } });
  await ctx.request('POST', `/api/v1/members/${id}/restore`);

  const archive = auditRows(ctx, 'action = ?', ['member.archive'])[0];
  assert.equal(archive.entity_id, String(id));
  assert.equal(JSON.parse(archive.after_json).reason, 'shifted to Chennai');
  assert.equal(JSON.parse(archive.after_json).status, 'archived');

  const restore = auditRows(ctx, 'action = ?', ['member.restore'])[0];
  assert.equal(JSON.parse(restore.after_json).status, 'active');
});

test('administrative actions are audited too', async (t) => {
  const ctx = await ownerCtx(t);

  await ctx.request('POST', '/api/v1/users', {
    body: { email: 'newstaff@regym.test', name: 'New Staff', role: 'staff', password: 'a-good-passphrase' },
  });
  await ctx.request('PATCH', '/api/v1/settings', { body: { 'billing.admission_fee_paise': 60000 } });

  const userCreate = auditRows(ctx, 'action = ?', ['user.create'])[0];
  assert.ok(userCreate, 'user creation audited');
  assert.equal(JSON.parse(userCreate.after_json).role, 'staff');

  const settingsUpdate = auditRows(ctx, 'action = ?', ['settings.update'])[0];
  assert.ok(settingsUpdate, 'settings update audited');
  assert.equal(JSON.parse(settingsUpdate.after_json)['billing.admission_fee_paise'], 60000);
  assert.equal(JSON.parse(settingsUpdate.before_json)['billing.admission_fee_paise'], 50000);
});

test('sign-in is audited for both success and failure', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'staff@regym.test', password: 'wrong' },
  });
  await ctx.login('staff@regym.test', STAFF_PASSWORD);

  const failed = auditRows(ctx, 'action = ?', ['auth.login_failed']);
  const success = auditRows(ctx, 'action = ?', ['auth.login']);
  assert.equal(failed.length, 1);
  assert.equal(success.length, 1);
  assert.ok(!failed[0].after_json.includes('wrong'), 'the attempted password is never stored');
});

test('the audit trail is queryable by entity, action and page', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'Query Me', mobile: '9876543210' },
  });
  const id = created.body.data.member.id;
  await ctx.request('PATCH', `/api/v1/members/${id}`, { body: { notes: 'pays monthly' } });
  await ctx.request('PATCH', `/api/v1/members/${id}`, { body: { notes: 'pays quarterly' } });

  const byEntity = await ctx.request('GET', `/api/v1/audit?entity=member&entity_id=${id}`);
  assert.equal(byEntity.status, 200);
  assert.equal(byEntity.body.data.length, 3, 'create + two updates');

  const byAction = await ctx.request('GET', '/api/v1/audit?action=member.update');
  assert.equal(byAction.body.data.length, 2);

  const paged = await ctx.request('GET', '/api/v1/audit?page=1&page_size=2');
  assert.equal(paged.body.data.length, 2);
  assert.equal(paged.body.meta.total, 4, 'login + create + two updates');
  assert.equal(paged.body.meta.total_pages, 2);

  const newestFirst = paged.body.data[0];
  assert.equal(newestFirst.after.notes, 'pays quarterly', 'API returns parsed before/after objects');

  const badEntity = await ctx.request('GET', '/api/v1/audit?entity=nonsense');
  assert.equal(badEntity.status, 422);
});

test('the audit trail cannot be edited or deleted through the API', async (t) => {
  const ctx = await ownerCtx(t);
  await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'Immutable', mobile: '9876543210' },
  });

  const patch = await ctx.request('PATCH', '/api/v1/audit/1', { body: { action: 'nothing' } });
  assert.ok([404, 405].includes(patch.status), `expected no such route, got ${patch.status}`);

  const remove = await ctx.request('DELETE', '/api/v1/audit/1');
  assert.ok([404, 405].includes(remove.status));

  const count = ctx.db.prepare('SELECT COUNT(*) AS total FROM audit_log').get().total;
  assert.ok(count >= 1, 'rows are intact');
});

test('archived and deactivated accounts leave a readable trail', async (t) => {
  const ctx = await ownerCtx(t);
  const created = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '7637', name: 'History Keeper', mobile: '9876543210' },
  });
  const id = created.body.data.member.id;
  await ctx.request('POST', `/api/v1/members/${id}/archive`, { body: { reason: 'left' } });

  // Disable the staff account, then confirm the audit rows still read correctly.
  await ctx.request('PATCH', `/api/v1/users/${ctx.staffId}`, { body: { is_active: false } });

  const rows = await ctx.request('GET', `/api/v1/audit?entity=member&entity_id=${id}`);
  assert.equal(rows.status, 200);
  assert.ok(rows.body.data.length >= 1);
  assert.match(rows.body.data[0].actor_label, /owner:/, 'actor label is a snapshot, not a join');
});
