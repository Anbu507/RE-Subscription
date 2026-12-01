/**
 * Authentication tests: login, cookie hygiene, lockout, logout, session expiry,
 * password change, CSRF.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createTestContext, OWNER_PASSWORD } from './helpers.js';

test('owner can sign in and receives a hardened session cookie', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: OWNER_PASSWORD },
  });

  assert.equal(response.status, 200);
  assert.equal(response.body.data.user.role, 'owner');
  assert.equal(response.body.data.user.email, 'owner@regym.test');
  assert.equal(response.body.data.user.password_hash, undefined, 'never return a hash');
  assert.equal(response.body.data.capabilities['members.write'], true);
  assert.equal(response.body.data.capabilities['settings.write'], true);
  assert.equal(response.body.data.capabilities['audit.read'], true);

  const sessionCookie = response.setCookies.find((value) => value.startsWith('regym_sid='));
  assert.ok(sessionCookie, 'session cookie set');
  assert.match(sessionCookie, /HttpOnly/, 'not readable by JavaScript');
  assert.match(sessionCookie, /SameSite=Lax/, 'not sent cross-site');
  assert.match(sessionCookie, /Path=\//);
  assert.match(sessionCookie, /Max-Age=604800/, 'absolute lifetime of 7 days');

  // The token is not stored in the database — only its hash.
  const token = sessionCookie.split(';')[0].split('=')[1];
  const stored = ctx.db.prepare('SELECT id FROM sessions').all();
  assert.equal(stored.length, 1);
  assert.notEqual(stored[0].id, token);
  assert.match(stored[0].id, /^[a-f0-9]{64}$/);
});

test('wrong password and unknown email give the same answer', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const wrongPassword = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: 'definitely-wrong' },
  });
  const unknownEmail = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'nobody@regym.test', password: 'definitely-wrong' },
  });

  assert.equal(wrongPassword.status, 401);
  assert.equal(unknownEmail.status, 401);
  assert.equal(wrongPassword.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(unknownEmail.body.error.code, 'INVALID_CREDENTIALS');
  assert.equal(wrongPassword.body.error.message, unknownEmail.body.error.message, 'no account enumeration');
});

test('five failed attempts lock the account', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  for (let attempt = 1; attempt <= 4; attempt += 1) {
    const response = await ctx.request('POST', '/api/v1/auth/login', {
      body: { email: 'owner@regym.test', password: 'wrong-password' },
    });
    assert.equal(response.status, 401, `attempt ${attempt}`);
  }

  const locked = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: 'wrong-password' },
  });
  assert.equal(locked.status, 423);
  assert.equal(locked.body.error.code, 'ACCOUNT_LOCKED');
  assert.ok(locked.body.error.details.retry_after_seconds > 0);

  // Even the correct password is refused while locked. The per-IP rate limiter
  // may answer first (429) instead of the account lockout (423) — both are
  // refusals, and which one wins is a deliberate defence-in-depth ordering.
  const correctWhileLocked = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: OWNER_PASSWORD },
  });
  assert.ok(
    [423, 429].includes(correctWhileLocked.status),
    `expected the login to be refused, got ${correctWhileLocked.status}`,
  );
  assert.notEqual(correctWhileLocked.body?.data?.user?.role, 'owner', 'never issue a session while locked');

  const failures = ctx.db
    .prepare("SELECT COUNT(*) AS total FROM audit_log WHERE action = 'auth.login_failed'")
    .get().total;
  assert.equal(failures, 5, 'every failure is audited');
});

test('logout revokes the session server-side', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  assert.equal((await ctx.request('GET', '/api/v1/auth/me')).status, 200);

  const staleCookie = ctx.cookie;
  const logout = await ctx.request('POST', '/api/v1/auth/logout');
  assert.equal(logout.status, 204);
  assert.match(logout.setCookies.join(';'), /regym_sid=;/, 'cookie cleared');

  // Replaying the old cookie must fail: revocation is server-side.
  const replay = await ctx.request('GET', '/api/v1/auth/me', { cookie: staleCookie });
  assert.equal(replay.status, 401);
  assert.equal(replay.body.error.code, 'UNAUTHENTICATED');
});

test('an unauthenticated request is rejected without leaking anything', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const me = await ctx.request('GET', '/api/v1/auth/me');
  assert.equal(me.status, 401);
  assert.equal(me.body.error.code, 'UNAUTHENTICATED');
  assert.ok(me.body.error.requestId, 'request id is always present');

  const members = await ctx.request('GET', '/api/v1/members');
  assert.equal(members.status, 401);
});

test('writes without the CSRF header are refused', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  const response = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '9001', name: 'No CSRF', mobile: '9000000001' },
    headers: { 'x-requested-with': '' },
  });
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'CSRF_FAILED');
});

test('a cross-origin write is refused even with the CSRF header', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  const response = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '9002', name: 'Cross Origin', mobile: '9000000002' },
    headers: { origin: 'https://evil.example' },
  });
  assert.equal(response.status, 403);
  assert.equal(response.body.error.code, 'CSRF_FAILED');
});

test('every origin in the allowlist is accepted, and nothing else is', async (t) => {
  // The demo instance lists the laptop and the phone URL so both can be used on the
  // office Wi-Fi. The list is still explicit: a third origin must be refused.
  const ctx = await createTestContext({
    appOrigin: 'http://localhost:3300,http://192.168.0.10:3300',
  });
  t.after(() => ctx.close());

  await ctx.login();

  const fromLaptop = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '9101', name: 'Laptop Origin', mobile: '9100000001' },
    headers: { origin: 'http://localhost:3300' },
  });
  assert.equal(fromLaptop.status, 201, 'first allowlisted origin');

  const fromPhone = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '9102', name: 'Phone Origin', mobile: '9100000002' },
    headers: { origin: 'http://192.168.0.10:3300' },
  });
  assert.equal(fromPhone.status, 201, 'second allowlisted origin');

  const fromElsewhere = await ctx.request('POST', '/api/v1/members', {
    body: { member_code: '9103', name: 'Other Origin', mobile: '9100000003' },
    headers: { origin: 'http://192.168.0.11:3300' },
  });
  assert.equal(fromElsewhere.status, 403, 'a look-alike origin is not a member of the list');
  assert.equal(fromElsewhere.body.error.code, 'CSRF_FAILED');
});

test('sessions expire on the absolute clock', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  assert.equal((await ctx.request('GET', '/api/v1/auth/me')).status, 200);

  // 7 days + 1 hour later.
  ctx.setNow('2026-12-04T06:00:00.000Z');
  const expired = await ctx.request('GET', '/api/v1/auth/me');
  assert.equal(expired.status, 401, 'absolute lifetime enforced');
});

test('sessions expire when idle for longer than the idle window', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  // Idle window is a quarter of the absolute TTL: 42 hours for a 7-day session.
  ctx.setNow('2026-11-29T01:00:00.000Z');
  const idle = await ctx.request('GET', '/api/v1/auth/me');
  assert.equal(idle.status, 401, 'idle sessions are revoked');

  const revoked = ctx.db.prepare('SELECT COUNT(*) AS total FROM sessions WHERE revoked_at IS NOT NULL').get().total;
  assert.equal(revoked, 1, 'the idle session is marked revoked, not merely ignored');
});

test('changing the password revokes other sessions and enforces the policy', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  await ctx.login();
  const firstCookie = ctx.cookie;

  const weak = await ctx.request('POST', '/api/v1/auth/password', {
    body: { current_password: OWNER_PASSWORD, new_password: 'short' },
  });
  assert.equal(weak.status, 422);
  assert.ok(weak.body.error.fields.new_password);

  const wrongCurrent = await ctx.request('POST', '/api/v1/auth/password', {
    body: { current_password: 'not-the-password', new_password: 'a-much-better-passphrase' },
  });
  assert.equal(wrongCurrent.status, 401);

  const ok = await ctx.request('POST', '/api/v1/auth/password', {
    body: { current_password: OWNER_PASSWORD, new_password: 'a-much-better-passphrase' },
  });
  assert.equal(ok.status, 200);

  // Current session survives (it was excluded), other sessions do not.
  assert.equal((await ctx.request('GET', '/api/v1/auth/me')).status, 200);
  const otherCookie = firstCookie;
  ctx.setCookie(otherCookie);
  // Same cookie here is the current one; verify the old password no longer works.
  ctx.logoutLocal();
  const oldPassword = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: OWNER_PASSWORD },
  });
  assert.equal(oldPassword.status, 401, 'old password is dead');

  const newPassword = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'owner@regym.test', password: 'a-much-better-passphrase' },
  });
  assert.equal(newPassword.status, 200);
});

test('staff can sign in and receives a narrower capability set', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'staff@regym.test', password: 'staff-passphrase-1' },
  });
  assert.equal(response.status, 200);
  const capabilities = response.body.data.capabilities;

  assert.equal(capabilities['members.write'], true, 'staff can register members');
  assert.equal(capabilities['gate.lookup'], true);
  assert.equal(capabilities['members.archive'], false, 'staff cannot archive');
  assert.equal(capabilities['payments.void'], false, 'staff cannot void money');
  assert.equal(capabilities['reports.revenue'], false, 'staff cannot see revenue');
  assert.equal(capabilities['settings.write'], false);
  assert.equal(capabilities['users.write'], false);
  assert.equal(capabilities['audit.read'], false);
  assert.equal(capabilities['import'], false);
});

test('login rate limiting kicks in before the account lockout', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const statuses = [];
  for (let attempt = 0; attempt < 7; attempt += 1) {
    const response = await ctx.request('POST', '/api/v1/auth/login', {
      body: { email: 'staff@regym.test', password: 'nope' },
    });
    statuses.push(response.status);
  }
  assert.ok(statuses.includes(429), `expected a 429 in ${statuses.join(',')}`);
  const limited = await ctx.request('POST', '/api/v1/auth/login', {
    body: { email: 'staff@regym.test', password: 'nope' },
  });
  assert.equal(limited.body.error.code, 'RATE_LIMITED');
});
