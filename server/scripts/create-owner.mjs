#!/usr/bin/env node
/**
 * Create the first owner account (or any account) from the command line.
 *
 *   node server/scripts/create-owner.mjs --email owner@example.com --name "Saravanan"
 *
 * The password is NEVER passed as an argument (arguments leak into shell history
 * and the process list). It is read from the terminal with echo disabled, or from
 * stdin when not a TTY:
 *
 *   printf 'the-password' | node server/scripts/create-owner.mjs --email ... --name ...
 */
import { createInterface } from 'node:readline';
import { loadConfig } from '../src/config.js';
import { openDatabase } from '../src/db/index.js';
import { runMigrations } from '../src/db/migrate.js';
import { seedReferenceData } from '../src/db/seed.js';
import { hashPassword, passwordProblems } from '../src/lib/password.js';
import * as usersRepo from '../src/repositories/users.repo.js';

function argValue(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

/** Read a line from stdin; hides typing when attached to a terminal. */
function readHidden(prompt) {
  return new Promise((resolve, reject) => {
    const stdin = process.stdin;
    if (!stdin.isTTY) {
      let data = '';
      stdin.setEncoding('utf8');
      stdin.on('data', (chunk) => {
        data += chunk;
      });
      stdin.on('end', () => resolve(data.split(/\r?\n/)[0]));
      stdin.on('error', reject);
      return;
    }

    process.stdout.write(prompt);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding('utf8');

    let value = '';
    const onData = (char) => {
      if (char === '\u0003') {
        // Ctrl-C
        stdin.setRawMode(false);
        stdin.pause();
        process.stdout.write('\n');
        reject(new Error('cancelled'));
        return;
      }
      if (char === '\r' || char === '\n') {
        stdin.setRawMode(false);
        stdin.pause();
        stdin.removeListener('data', onData);
        process.stdout.write('\n');
        resolve(value);
        return;
      }
      if (char === '\u007f') {
        value = value.slice(0, -1);
        return;
      }
      value += char;
    };
    stdin.on('data', onData);
  });
}

async function main() {
  const email = (argValue('email') ?? '').trim().toLowerCase();
  const name = (argValue('name') ?? '').trim();
  const role = (argValue('role') ?? 'owner').trim();
  const passwordFromEnv = process.env.REGYM_ACCOUNT_PASSWORD;

  if (!email || !name) {
    console.error('Usage: node server/scripts/create-owner.mjs --email <email> --name "<name>" [--role owner|staff]');
    process.exit(1);
  }
  if (!['owner', 'staff'].includes(role)) {
    console.error('--role must be owner or staff');
    process.exit(1);
  }

  const password = passwordFromEnv ?? (process.stdin.isTTY ? await readHidden('Password (not echoed): ') : await readHidden(''));
  const problems = passwordProblems(password, { email, name });
  if (problems.length > 0) {
    console.error(`Password rejected: ${problems.join(' ')}`);
    process.exit(1);
  }

  const config = loadConfig();
  const db = openDatabase({ path: config.databasePath });
  runMigrations(db);
  seedReferenceData(db);

  try {
    if (usersRepo.findByEmail(db, email)) {
      console.error(`An account with ${email} already exists.`);
      process.exitCode = 1;
      return;
    }
    const now = new Date().toISOString();
    const id = usersRepo.insert(db, {
      email,
      name,
      passwordHash: await hashPassword(password, config.scrypt),
      role,
      createdAt: now,
      updatedAt: now,
    });
    console.log(
      JSON.stringify({ level: 'info', event: 'account.created', id, email, role, database: config.databasePath }),
    );
  } finally {
    db.close();
  }
}

// readline import kept for future interactive confirmations
void createInterface;

main().catch((error) => {
  console.error(`Failed: ${error.message}`);
  process.exit(1);
});
