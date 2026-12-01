/**
 * Configuration tests.
 *
 * `APP_ORIGIN` is a security setting (the CSRF allowlist), so its parsing rules are
 * pinned down here rather than discovered in production.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { loadConfig } from '../src/config.js';

const base = {
  NODE_ENV: 'test',
  DATABASE_PATH: ':memory:',
  COOKIE_SECURE: 'false',
};

test('a single APP_ORIGIN becomes a one-entry allowlist', () => {
  const config = loadConfig({ ...base, APP_ORIGIN: 'http://localhost:5173' });
  assert.deepEqual(config.appOrigins, ['http://localhost:5173']);
  assert.equal(config.appOrigin, 'http://localhost:5173');
});

test('a comma-separated APP_ORIGIN is an explicit allowlist', () => {
  const config = loadConfig({
    ...base,
    APP_ORIGIN: 'http://localhost:3300, http://192.168.0.167:3300',
  });
  assert.deepEqual(config.appOrigins, ['http://localhost:3300', 'http://192.168.0.167:3300']);
  assert.equal(config.appOrigin, 'http://localhost:3300', 'the first origin stays the primary one');
});

test('trailing slashes and duplicates do not create distinct origins', () => {
  const config = loadConfig({
    ...base,
    APP_ORIGIN: 'http://localhost:3000/,http://localhost:3000',
  });
  assert.deepEqual(config.appOrigins, ['http://localhost:3000', 'http://localhost:3000']);
});

test('an invalid origin fails at boot instead of at request time', () => {
  assert.throws(() => loadConfig({ ...base, APP_ORIGIN: 'not a url' }), /invalid URL/);
  assert.throws(() => loadConfig({ ...base, APP_ORIGIN: 'http://ok.example,not a url' }), /invalid URL/);
  // A value that contains only separators resolves to an empty allowlist.
  assert.throws(() => loadConfig({ ...base, APP_ORIGIN: ' , ' }), /at least one origin/);
  // An absent or empty value falls back to the development default instead.
  assert.deepEqual(loadConfig({ ...base, APP_ORIGIN: '' }).appOrigins, ['http://localhost:5173']);
  assert.deepEqual(loadConfig({ ...base }).appOrigins, ['http://localhost:5173']);
});

test('production requires https for every configured origin', () => {
  assert.throws(
    () => loadConfig({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'http://localhost:3000' }),
    /https/,
  );
  assert.throws(
    () =>
      loadConfig({
        ...base,
        NODE_ENV: 'production',
        APP_ORIGIN: 'https://gym.example.com,http://192.168.0.167:3000',
      }),
    /https/,
  );

  const config = loadConfig({ ...base, NODE_ENV: 'production', APP_ORIGIN: 'https://gym.example.com' });
  assert.deepEqual(config.appOrigins, ['https://gym.example.com']);

  // COOKIE_SECURE is not in this environment, so it must default to secure in production.
  const production = loadConfig({
    NODE_ENV: 'production',
    DATABASE_PATH: ':memory:',
    APP_ORIGIN: 'https://gym.example.com',
  });
  assert.equal(production.cookieSecure, true, 'secure cookies are the default in production');
  assert.equal(config.cookieSecure, false, 'an explicit COOKIE_SECURE=false is honoured');
});

test('session policy derives an idle window and validates the TTL', () => {
  const config = loadConfig({ ...base, APP_ORIGIN: 'http://localhost:3000', SESSION_TTL_HOURS: '168' });
  assert.equal(config.sessionTtlHours, 168);
  assert.equal(config.sessionIdleMinutes, 2520, 'a quarter of the absolute lifetime');

  assert.throws(
    () => loadConfig({ ...base, APP_ORIGIN: 'http://localhost:3000', SESSION_TTL_HOURS: '0' }),
    /between 1 and 2160/,
  );
});
