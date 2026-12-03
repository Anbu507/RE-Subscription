/**
 * Request validation. Every boundary is validated with zod before it reaches a
 * service, so services can assume well-formed input and the API can report
 * field-level problems the gym owner can act on.
 */
import { z } from 'zod';
import { isValidISODate } from '../domain/dates.js';
import { MAX_AMOUNT_PAISE } from '../domain/money.js';
import { AppError } from './errors.js';

/** Human labels for API field names, used in error messages. */
const FIELD_LABELS = {
  member_code: 'Member ID',
  name: 'Name',
  mobile: 'Mobile number',
  alt_mobile: 'Alternate mobile number',
  join_date: 'Join date',
  dob: 'Date of birth',
  address: 'Address',
  notes: 'Notes',
  gender: 'Gender',
  email: 'Email',
  password: 'Password',
  current_password: 'Current password',
  new_password: 'New password',
  role: 'Role',
  reason: 'Reason',
  is_active: 'Active',
  page: 'Page',
  page_size: 'Page size',
  status: 'Status',
  expiry: 'Expiry filter',
  sort: 'Sort order',
  q: 'Search',
  entity: 'Entity',
  entity_id: 'Entity id',
  action: 'Action',
  member_id: 'Member id',
  subscription_id: 'Subscription id',
  amount_paise: 'Amount',
};

export const isoDate = z
  .string()
  .refine((value) => isValidISODate(value), { message: 'Use a real date in YYYY-MM-DD form.' });

export const memberCode = z
  .string()
  .trim()
  .min(1, 'Member ID is required.')
  .max(20, 'Member ID can be at most 20 characters.')
  .regex(/^[A-Za-z0-9][A-Za-z0-9_-]*$/, 'Use letters, digits, hyphen or underscore (no spaces).');

export const mobileNumber = z
  .string()
  .trim()
  .regex(/^[0-9]{10}$/, 'Enter a 10-digit mobile number.');

export const paise = z
  .number()
  .int('Amounts must be whole paise.')
  .min(0)
  .max(MAX_AMOUNT_PAISE, 'That amount is unrealistically large.');

export const pageNumber = z.coerce.number().int().min(1).default(1);
export const pageSize = z.coerce.number().int().min(1).max(100).default(25);

/**
 * Turn a zod failure into `{ field: message }`.
 * @param {import('zod').ZodError} error
 */
export function fieldErrorsFrom(error) {
  /** @type {Record<string,string>} */
  const fields = {};
  for (const issue of error.issues ?? []) {
    const path = issue.path.length > 0 ? issue.path.join('.') : '_';
    const label = FIELD_LABELS[path] ?? path;
    if (!fields[path]) {
      fields[path] = issue.code === 'unrecognized_keys' ? 'Unexpected field.' : issue.message;
      if (issue.code !== 'unrecognized_keys' && label !== path) {
        fields[path] = `${label}: ${issue.message}`;
      }
    }
  }
  return fields;
}

/**
 * @template T
 * @param {import('zod').ZodType<T>} schema
 * @param {unknown} value
 * @returns {T}
 */
export function parseOrThrow(schema, value) {
  const result = schema.safeParse(value);
  if (!result.success) throw AppError.validation(fieldErrorsFrom(result.error));
  return result.data;
}

/** @param {import('zod').ZodTypeAny} schema @param {import('express').Request} req */
export function bodyOf(schema, req) {
  return parseOrThrow(schema, req.body ?? {});
}

/** @param {import('zod').ZodTypeAny} schema @param {import('express').Request} req */
export function queryOf(schema, req) {
  return parseOrThrow(schema, req.query ?? {});
}

/** @param {string|number} value */
export function idParam(value) {
  const id = Number(value);
  if (!Number.isInteger(id) || id < 1) throw AppError.validation({ id: 'Invalid identifier.' });
  return id;
}

// --- schemas used by more than one route ---------------------------------------

export const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
    password: z.string().min(1, 'Enter your password.'),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    current_password: z.string().min(1, 'Enter your current password.'),
    new_password: z.string().min(1, 'Enter a new password.'),
  })
  .strict();

export const createUserSchema = z
  .object({
    email: z.string().trim().toLowerCase().email('Enter a valid email address.'),
    name: z.string().trim().min(1, 'Name is required.').max(80),
    role: z.enum(['owner', 'staff']),
    password: z.string().min(1, 'Choose a password.'),
  })
  .strict();

export const patchUserSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    role: z.enum(['owner', 'staff']).optional(),
    is_active: z.boolean().optional(),
  })
  .strict();

export const resetPasswordSchema = z
  .object({ new_password: z.string().min(1, 'Choose a password.') })
  .strict();

// --- Phase 4: subscriptions and payments --------------------------------------

export const PAYMENT_METHODS = ['cash', 'upi', 'card', 'bank', 'other'];

/** A period the owner invented, rather than one of the configured plans. */
const customPeriodSchema = z
  .object({
    label: z.string().trim().min(1).max(60).optional(),
    price_paise: z.number().int().min(0).max(MAX_AMOUNT_PAISE),
    duration_months: z.number().int().min(0).max(120).optional(),
    duration_days: z.number().int().min(0).max(3650).optional(),
    end_date: isoDate.optional(),
  })
  .strict();

/** Payment taken in the same breath as the membership. */
const inlinePaymentSchema = z
  .object({
    amount_paise: z.number().int().min(1, 'Enter an amount greater than zero.').max(MAX_AMOUNT_PAISE),
    method: z.enum(PAYMENT_METHODS),
    paid_on: isoDate.optional(),
    client_ref: z.string().trim().min(8).max(64).optional(),
    reference: z.string().trim().max(80).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
  })
  .strict();

export const createSubscriptionSchema = z
  .object({
    plan_id: z.number().int().positive().optional(),
    custom: customPeriodSchema.optional(),
    start_date: isoDate.optional(),
    discount_paise: z.number().int().min(0).max(MAX_AMOUNT_PAISE).optional(),
    admission_fee_paise: z.number().int().min(0).max(MAX_AMOUNT_PAISE).optional(),
    notes: z.string().trim().max(500).optional().nullable(),
    override: z
      .object({
        allow_overlap: z.boolean().optional(),
        reason: z.string().trim().max(200).optional().nullable(),
      })
      .strict()
      .optional(),
    payment: inlinePaymentSchema.optional(),
  })
  .strict()
  .refine((value) => Boolean(value.plan_id) !== Boolean(value.custom), {
    message: 'Choose a plan or a custom period.',
    path: ['plan_id'],
  });

export const recordPaymentSchema = z
  .object({
    member_id: z.number().int().positive(),
    subscription_id: z.number().int().positive().optional().nullable(),
    amount_paise: z.number().int().min(1, 'Enter an amount greater than zero.').max(MAX_AMOUNT_PAISE),
    method: z.enum(PAYMENT_METHODS),
    paid_on: isoDate.optional(),
    reference: z.string().trim().max(80).optional().nullable(),
    notes: z.string().trim().max(500).optional().nullable(),
    client_ref: z.string().trim().min(8).max(64).optional(),
  })
  .strict();

export const cancelSubscriptionSchema = z
  .object({ reason: z.string().trim().min(3, 'Give a short reason.').max(200) })
  .strict();

export const voidPaymentSchema = z
  .object({ reason: z.string().trim().min(3, 'Give a short reason.').max(200) })
  .strict();

export const paymentsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    method: z.enum(PAYMENT_METHODS).optional(),
    member_id: z.coerce.number().int().positive().optional(),
    include_voided: z.enum(['true', 'false']).optional(),
    page: pageNumber,
    page_size: pageSize,
  })
  .strict();

export const queueQuerySchema = z
  .object({ limit: z.coerce.number().int().min(1).max(500).default(100) })
  .strict();

export const createPlanSchema = z
  .object({
    code: z
      .string()
      .trim()
      .min(1)
      .max(12)
      .regex(/^[A-Za-z0-9]+$/, 'Use letters and digits only (for example 1M or 12M).'),
    name: z.string().trim().min(1, 'Name is required.').max(60),
    duration_months: z.number().int().min(0).max(120).default(0),
    duration_days: z.number().int().min(0).max(3650).default(0),
    price_paise: z.number().int().min(0).max(MAX_AMOUNT_PAISE),
    sort_order: z.number().int().min(0).max(999).optional(),
  })
  .strict()
  .refine((value) => value.duration_months > 0 || value.duration_days > 0, {
    message: 'A plan needs a duration.',
    path: ['duration_months'],
  });

export const patchPlanSchema = z
  .object({
    name: z.string().trim().min(1).max(60).optional(),
    duration_months: z.number().int().min(0).max(120).optional(),
    duration_days: z.number().int().min(0).max(3650).optional(),
    price_paise: z.number().int().min(0).max(MAX_AMOUNT_PAISE).optional(),
    is_active: z.boolean().optional(),
    sort_order: z.number().int().min(0).max(999).optional(),
  })
  .strict();

// --- Phase 5: reports and exports ---------------------------------------------

/** A report range may not be inverted, and may not be absurdly wide. */
const MAX_RANGE_DAYS = 1096;

function checkRange(value) {
  if (!value.from || !value.to) return true;
  return value.from <= value.to;
}

export const reportsQuerySchema = z
  .object({
    from: isoDate.optional(),
    to: isoDate.optional(),
    granularity: z.enum(['daily', 'monthly']).optional(),
  })
  .strict()
  .refine(checkRange, { message: '"From" must not be after "To".', path: ['to'] });

export const dailyReportQuerySchema = z.object({ date: isoDate.optional() }).strict();

export const exportQuerySchema = z
  .object({ from: isoDate.optional(), to: isoDate.optional() })
  .strict()
  .refine(checkRange, { message: '"From" must not be after "To".', path: ['to'] });

export { MAX_RANGE_DAYS };
