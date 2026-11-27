/**
 * Minimal structured logger: one JSON object per line on stdout.
 *
 * Two deliberate rules:
 *  1. PII is never logged. Log `member_id`, never a name, mobile or address.
 *  2. Anything whose key looks like a credential is redacted, defensively,
 *     even if a caller passes it by mistake.
 */

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

const REDACT_KEY = /pass(word)?|secret|token|cookie|authorization|api[-_]?key|session/i;

function redact(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (depth > 4) return '[deep]';
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  if (value instanceof Error) {
    return { name: value.name, message: value.message, code: value.code };
  }
  if (typeof value === 'object') {
    /** @type {Record<string, unknown>} */
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = REDACT_KEY.test(k) ? '[redacted]' : redact(v, depth + 1);
    }
    return out;
  }
  return value;
}

/**
 * @param {object} opts
 * @param {string} [opts.level]
 * @param {(line: string) => void} [opts.sink]
 * @param {() => Date} [opts.now]
 */
export function createLogger({ level = 'info', sink, now = () => new Date() } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  const write = sink ?? ((line) => process.stdout.write(`${line}\n`));

  function emit(lvl, message, fields) {
    if (LEVELS[lvl] < threshold) return;
    const record = {
      level: lvl,
      time: now().toISOString(),
      msg: String(message),
      ...(fields ? redact(fields) : {}),
    };
    try {
      write(JSON.stringify(record));
    } catch {
      write(JSON.stringify({ level: 'error', msg: 'logger serialisation failed' }));
    }
  }

  return {
    debug: (m, f) => emit('debug', m, f),
    info: (m, f) => emit('info', m, f),
    warn: (m, f) => emit('warn', m, f),
    error: (m, f) => emit('error', m, f),
    /** For tests: silence everything. */
    silent: () => {},
  };
}

export const logger = createLogger({ level: process.env.LOG_LEVEL || 'info' });
