/**
 * One error type for every expected failure. Routes throw these; the error
 * handler turns them into `{ error: { code, message, ... } }` with a stable
 * machine-readable code the frontend can branch on.
 *
 * Message rule: written for a gym owner, not a developer. No SQL, no stack.
 */

/** @type {Record<string, { status: number, message: string }>} */
export const ERROR_CATALOGUE = {
  VALIDATION_FAILED: { status: 422, message: 'Some details need fixing.' },
  IMMUTABLE_FIELD: { status: 422, message: 'This value cannot be changed once the record exists.' },
  INVALID_AMOUNT: { status: 422, message: 'Enter a whole amount greater than zero.' },
  INVALID_DATE: { status: 422, message: 'Enter a valid date.' },
  UNAUTHENTICATED: { status: 401, message: 'Please sign in again.' },
  INVALID_CREDENTIALS: { status: 401, message: 'Email or password is incorrect.' },
  ACCOUNT_LOCKED: { status: 423, message: 'Too many failed attempts. Try again later.' },
  ACCOUNT_DISABLED: { status: 403, message: 'This account has been disabled.' },
  FORBIDDEN: { status: 403, message: 'You do not have permission to do that.' },
  CSRF_FAILED: { status: 403, message: 'Request blocked for safety. Reload the page and try again.' },
  NOT_FOUND: { status: 404, message: 'That record could not be found.' },
  ROUTE_NOT_FOUND: { status: 404, message: 'Unknown endpoint.' },
  METHOD_NOT_ALLOWED: { status: 405, message: 'That action is not available.' },
  MEMBER_CODE_TAKEN: { status: 409, message: 'That Member ID is already in use.' },
  EMAIL_TAKEN: { status: 409, message: 'An account with that email already exists.' },
  DUPLICATE_MOBILE_WARNING: { status: 409, message: 'A member with this mobile number already exists.' },
  PERIOD_OVERLAP: { status: 409, message: 'This period overlaps an existing subscription.' },
  ADMISSION_ALREADY_CHARGED: { status: 409, message: 'The admission fee was already charged for this member.' },
  PAYMENT_EXCEEDS_BALANCE: { status: 422, message: 'The amount is more than the balance due.' },
  SUBSCRIPTION_CANCELLED: { status: 409, message: 'That subscription is cancelled.' },
  MEMBER_ARCHIVED: { status: 409, message: 'This member is archived. Restore them first.' },
  PLAN_CODE_TAKEN: { status: 409, message: 'That plan code is already in use.' },
  PLAN_RETIRED: { status: 409, message: 'That plan is no longer offered.' },
  NOT_IMPLEMENTED: { status: 501, message: 'This feature arrives in a later phase.' },
  RATE_LIMITED: { status: 429, message: 'Too many requests. Wait a moment and try again.' },
  PAYLOAD_TOO_LARGE: { status: 413, message: 'That request is too large.' },
  INTERNAL: { status: 500, message: 'Something went wrong on our side.' },
};

export class AppError extends Error {
  /**
   * @param {keyof typeof ERROR_CATALOGUE} code
   * @param {object} [opts]
   * @param {string} [opts.message] override the catalogue message
   * @param {Record<string,string>} [opts.fields] per-field validation messages
   * @param {Record<string,unknown>} [opts.details] machine-readable extras (e.g. remaining_paise)
   * @param {number} [opts.status]
   * @param {Error} [opts.cause]
   */
  constructor(code, opts = {}) {
    const entry = ERROR_CATALOGUE[code] ?? ERROR_CATALOGUE.INTERNAL;
    super(opts.message ?? entry.message, opts.cause ? { cause: opts.cause } : undefined);
    this.name = 'AppError';
    this.code = code in ERROR_CATALOGUE ? code : 'INTERNAL';
    this.status = opts.status ?? entry.status;
    this.fields = opts.fields;
    this.details = opts.details;
    /** Expected errors are logged at warn; unexpected ones at error. */
    this.expected = true;
  }

  static validation(fields, message) {
    return new AppError('VALIDATION_FAILED', { fields, message });
  }

  static notFound(what = 'record') {
    return new AppError('NOT_FOUND', { message: `That ${what} could not be found.` });
  }

  static forbidden(message) {
    return new AppError('FORBIDDEN', message ? { message } : undefined);
  }
}

/**
 * Translate a raw SQLite failure into something safe to show.
 * The DB is the last line of defence; when it fires, the API should say so
 * in the gym owner's language instead of leaking constraint names.
 */
export function fromSqliteError(error) {
  const message = String(error?.message ?? '');
  /** @type {Record<number, () => AppError>} */
  const byCode = {
    2067: () => new AppError('MEMBER_CODE_TAKEN'), // any UNIQUE violation
    1555: () => new AppError('MEMBER_CODE_TAKEN'),
    275: () => new AppError('VALIDATION_FAILED', { message: 'The database rejected that value.' }),
    787: () => new AppError('VALIDATION_FAILED', { message: 'A related record is missing.' }),
    1811: () => new AppError('IMMUTABLE_FIELD', {
      message: message.replace(/^.*?:\s*/, '') || undefined,
    }),
  };
  const factory = byCode[error?.errcode];
  if (factory) return factory();
  return null;
}
