#!/usr/bin/env node
/**
 * Run the whole suite three times under different host timezones.
 *
 * Timezone correctness must not depend on the machine the tests run on. Node's
 * test runner spawns child processes, which capture stdout through a pipe; in
 * restricted environments that pipe can be denied, so this runner uses
 * stdio: 'inherit' (see the project notes on sandboxed spawn).
 */
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

const HERE = dirname(fileURLToPath(import.meta.url));
const TEST_GLOB = 'server/test/*.test.js';

const ZONES = ['Asia/Kolkata', 'UTC', 'America/New_York'];

function runOnce(timeZone) {
  return new Promise((resolvePromise) => {
    const child = spawn(
      process.execPath,
      ['--test', '--test-isolation=none', 'server/test/*.test.js'],
      { env: { ...process.env, TZ: timeZone }, stdio: 'inherit' },
    );
    child.on('exit', (code) => resolvePromise(code ?? 1));
    child.on('error', () => resolvePromise(1));
  });
}

let failures = 0;
for (const timeZone of ZONES) {
  process.stdout.write(`\n=== TZ=${timeZone} =========================================\n`);
  const code = await runOnce(timeZone);
  if (code !== 0) {
    failures += 1;
    process.stdout.write(`\n!! suite failed under TZ=${timeZone} (exit ${code})\n`);
  }
}

process.stdout.write(
  failures === 0
    ? `\nAll ${ZONES.length} timezone runs passed.\n`
    : `\n${failures} of ${ZONES.length} timezone runs failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
