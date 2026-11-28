/**
 * Health and routing contract: the endpoints a deployment depends on.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { createTestContext, ROOT } from './helpers.js';

test('health reports the database and schema version without authentication', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await ctx.request('GET', '/api/v1/health');
  assert.equal(response.status, 200);
  assert.equal(response.body.status, 'ok');
  assert.equal(response.body.db, 'ok');
  assert.equal(response.body.schema_version, 1);
  assert.equal(response.body.env, 'test');
});

test('security headers are present on every response', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await ctx.request('GET', '/api/v1/health');
  assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(response.headers.get('x-frame-options'), 'DENY');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  assert.ok(response.headers.get('x-request-id'), 'correlation id');
  assert.equal(response.headers.get('x-powered-by'), null, 'technology is not advertised');
});

test('unknown endpoints answer with the standard error envelope', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const api = await ctx.request('GET', '/api/v1/does-not-exist');
  assert.equal(api.status, 404);
  assert.equal(api.body.error.code, 'ROUTE_NOT_FOUND');
  assert.ok(api.body.error.requestId);

  // Non-API paths belong to the SPA. These tests run with static serving disabled
  // (meta.serveWeb = false), which is the "frontend has not been built" case.
  const website = await ctx.request('GET', '/some/page');
  assert.equal(website.status, 503);
  assert.equal(website.body.error.code, 'WEB_NOT_BUILT');
  assert.match(website.body.error.message, /pnpm build/);
});

test('when the SPA is built, client-side routes are served the app shell', async (t) => {
  // The production server serves web/dist and falls back to index.html so that a
  // hard refresh on /members/12 works. This test asserts the wiring exists rather
  // than depending on a build having happened in this checkout.
  const distIndex = join(ROOT, 'web', 'dist', 'index.html');
  if (!existsSync(distIndex)) {
    t.skip('web/dist not built in this checkout');
    return;
  }

  const ctx = await createTestContext({ serveWeb: true });
  t.after(() => ctx.close());

  const shell = await ctx.request('GET', '/members/12');
  assert.equal(shell.status, 200);
  assert.match(String(shell.body), /<div id="root"/);

  const asset = await ctx.request('GET', '/favicon.svg');
  assert.equal(asset.status, 200);
});

test('malformed JSON is a validation error, not a crash', async (t) => {
  const ctx = await createTestContext();
  t.after(() => ctx.close());

  const response = await fetch(`${ctx.baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-requested-with': 'XMLHttpRequest' },
    body: '{"email": ',
  });
  assert.equal(response.status, 422);
  const body = await response.json();
  assert.equal(body.error.code, 'VALIDATION_FAILED');
});
