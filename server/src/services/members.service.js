/**
 * Member service.
 *
 * Responsibilities:
 *  - enforce the invariants the database cannot express alone (duplicate code,
 *    duplicate mobile detection, immutability of member identity);
 *  - write the audit trail in the same transaction as the change;
 *  - shape rows into the API view (status, days remaining, dues) so the client
 *    never re-implements the membership rules.
 */
import { AppError } from '../lib/errors.js';
import { addDaysISO, todayISO } from '../domain/dates.js';
import { computeMembershipStatus } from '../domain/status.js';
import { transaction } from '../db/index.js';
import * as membersRepo from '../repositories/members.repo.js';
import * as settingsRepo from '../repositories/settings.repo.js';
import * as subscriptionsRepo from '../repositories/subscriptions.repo.js';
import * as audit from './audit.service.js';

/** Fields a client may change after creation. Identity and money never move. */
const EDITABLE_FIELDS = ['name', 'mobile', 'alt_mobile', 'gender', 'dob', 'address', 'notes'];
const IMMUTABLE_FIELDS = ['member_code', 'join_date', 'status', 'archived_at', 'id'];

const COLUMN_OF = {
  name: 'name',
  mobile: 'mobile',
  alt_mobile: 'alt_mobile',
  gender: 'gender',
  dob: 'dob',
  address: 'address',
  notes: 'notes',
};

/**
 * @param {object} deps
 * @param {import('node:sqlite').DatabaseSync} deps.db
 * @param {object} deps.config
 * @param {() => Date} deps.now
 * @param {ReturnType<typeof import('./subscriptions.service.js').createSubscriptionsService>} deps.subscriptionsService
 * @param {ReturnType<typeof import('./payments.service.js').createPaymentsService>} deps.paymentsService
 */
export function createMembersService({ db, config, now, subscriptionsService, paymentsService }) {
  const isoNow = () => now().toISOString();
  const today = () => todayISO({ timeZone: config.timeZone, now: now() });

  function membershipConfig() {
    const windowDays = Number(settingsRepo.get(db, 'membership.expiring_window_days', config.expiringWindowDays)) || 0;
    const graceDays = Number(settingsRepo.get(db, 'membership.grace_days', 0)) || 0;
    return { windowDays, graceDays };
  }

  /**
   * @param {Record<string, any>} row
   * @param {{today: string, windowDays: number, graceDays: number}} ctx
   */
  function toView(row, ctx) {
    if (!row) return null;
    const status = computeMembershipStatus({
      endDate: row.end_date ?? null,
      cancelledAt: row.cancelled_at ?? null,
      today: ctx.today,
      expiringWindowDays: ctx.windowDays,
      graceDays: ctx.graceDays,
    });

    return {
      member: {
        id: row.id,
        member_code: row.member_code,
        name: row.name,
        mobile: row.mobile,
        alt_mobile: row.alt_mobile ?? null,
        gender: row.gender ?? null,
        dob: row.dob ?? null,
        address: row.address ?? null,
        photo_path: row.photo_path ?? null,
        notes: row.notes ?? null,
        status: row.status,
        join_date: row.join_date,
        archived_at: row.archived_at ?? null,
        archive_reason: row.archive_reason ?? null,
        created_at: row.created_at,
        updated_at: row.updated_at,
      },
      subscription: row.subscription_id
        ? {
            id: row.subscription_id,
            plan_code: row.plan_code,
            plan_name: row.plan_name,
            start_date: row.start_date,
            end_date: row.end_date,
            cancelled_at: row.cancelled_at ?? null,
            total_paise: row.total_paise ?? 0,
            paid_paise: row.paid_paise ?? 0,
            balance_paise: row.balance_paise ?? 0,
          }
        : null,
      status: status.status,
      days_remaining: status.daysRemaining,
      allowed_in: status.allowedIn,
      outstanding_paise: Number(row.balance_paise ?? 0),
      flags: {
        archived: row.status === 'archived',
        has_dues: Number(row.balance_paise ?? 0) > 0,
        admission_paid: Boolean(row.admission_paid),
      },
    };
  }

  function ctxNow() {
    const { windowDays, graceDays } = membershipConfig();
    return { today: today(), windowDays, graceDays };
  }

  /** Duplicate-mobile policy: warn by default, block when the client asks. */
  function duplicateWarnings(mobile, excludeId = 0) {
    if (!mobile) return [];
    const matches = membersRepo.findByMobile(db, mobile, excludeId);
    if (matches.length === 0) return [];
    return [
      {
        code: 'DUPLICATE_MOBILE',
        message: `${matches.length} other member(s) already use this mobile number.`,
        member_ids: matches.map((m) => m.id),
        member_codes: matches.map((m) => m.member_code),
        names: matches.map((m) => m.name),
      },
    ];
  }

  /**
   * @param {object} params
   * @param {Record<string, any>} params.input
   * @param {{user:{id:number}}|null} params.auth
   * @param {string|null} [params.ip]
   */
  function create({ input, auth, ip = null }) {
    const code = String(input.member_code).trim();
    const existing = membersRepo.findByCode(db, code);
    if (existing) {
      throw new AppError('MEMBER_CODE_TAKEN', {
        message: `Member ID ${code} is already used by ${existing.name}.`,
        fields: { member_code: 'Already in use.' },
        details: { member_id: existing.id },
      });
    }

    const warnings = duplicateWarnings(input.mobile ?? null);
    if (warnings.length > 0 && input.strict_duplicate_check) {
      throw new AppError('DUPLICATE_MOBILE_WARNING', {
        message: `A member with mobile ${input.mobile} already exists.`,
        fields: { mobile: 'Already registered to another member.' },
        details: warnings[0],
      });
    }

    const timestamp = isoNow();
    /** Filled inside the transaction when registration includes a membership. */
    let membershipCreated = null;
    const member = {
      memberCode: code,
      name: String(input.name).trim(),
      mobile: input.mobile ?? null,
      altMobile: input.alt_mobile ?? null,
      gender: input.gender ?? null,
      dob: input.dob ?? null,
      address: input.address ?? null,
      notes: input.notes ?? null,
      joinDate: input.join_date ?? today(),
      createdAt: timestamp,
      updatedAt: timestamp,
      createdBy: auth?.user?.id ?? null,
    };

    const id = transaction(db, () => {
      const newId = membersRepo.insert(db, member);
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'member.create',
        entity: 'member',
        entityId: newId,
        after: {
          member_code: member.memberCode,
          name: member.name,
          mobile: member.mobile,
          join_date: member.joinDate,
        },
        ip,
      });

      // Registration and the first membership are one operation: either both exist
      // or neither does. The counter should never end up with a member and no plan
      // because the payment step failed.
      if (input.subscription && subscriptionsService) {
        const created = membersRepo.findRawById(db, newId);
        const result = subscriptionsService.createInTransaction({
          member: created,
          input: input.subscription,
          auth,
          ip,
        });
        membershipCreated = result;
      }

      return newId;
    });

    const view = membersRepo.findById(db, id);
    return {
      member: toView(view, ctxNow()),
      warnings,
      subscription: membershipCreated?.subscription ?? null,
      payment: membershipCreated?.payment ?? null,
      receipt: membershipCreated?.receipt ?? null,
    };
  }

  /** Receives the subscription/payment created during registration (see create). */
  /**
   * Full profile: identity, current standing, every period and every payment.
   * @param {number} id
   */
  function get(id) {
    const row = membersRepo.findById(db, id);
    if (!row) throw AppError.notFound('member');

    const view = toView(row, ctxNow());
    const subscriptions = subscriptionsService ? subscriptionsService.listForMember(id) : [];
    const payments = paymentsService ? paymentsService.listForMember(id) : [];
    const money = subscriptionsRepo.moneySummaryForMember(db, id);

    return {
      ...view,
      subscriptions,
      payments,
      summary: {
        subscription_count: money.subscriptionCount,
        billed_paise: money.billedPaise,
        outstanding_paise: money.balancePaise,
        lifetime_paid_paise: payments.filter((payment) => !payment.voided_at).reduce((sum, p) => sum + p.amount_paise, 0),
        admission_paid: subscriptions.some((subscription) => subscription.admission_fee_paise > 0),
        first_joined: view.member.join_date,
      },
    };
  }

  /**
   * @param {object} params
   * @param {number} params.id
   * @param {Record<string, any>} params.input
   * @param {{user:{id:number}}|null} params.auth
   * @param {string|null} [params.ip]
   */
  function update({ id, input, auth, ip = null }) {
    const current = membersRepo.findRawById(db, id);
    if (!current) throw AppError.notFound('member');

    for (const field of IMMUTABLE_FIELDS) {
      if (field in input) {
        throw new AppError('IMMUTABLE_FIELD', {
          fields: { [field]: 'This cannot be changed once the member exists.' },
        });
      }
    }

    /** @type {Record<string, unknown>} */
    const patch = {};
    /** @type {Record<string, unknown>} */
    const changed = {};
    for (const field of EDITABLE_FIELDS) {
      if (!(field in input)) continue;
      const column = COLUMN_OF[field];
      const nextValue = input[field];
      const normalised = typeof nextValue === 'string' ? nextValue.trim() : nextValue;
      if (normalised === current[column]) continue;
      patch[column] = normalised;
      changed[field] = { from: current[column], to: normalised };
    }

    if (Object.keys(patch).length === 0) {
      return { member: toView(membersRepo.findById(db, id), ctxNow()), warnings: [] };
    }

    const warnings = 'mobile' in patch ? duplicateWarnings(patch.mobile ?? null, id) : [];
    const timestamp = isoNow();

    transaction(db, () => {
      membersRepo.updateFields(db, id, patch, timestamp);
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'member.update',
        entity: 'member',
        entityId: id,
        before: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.from])),
        after: Object.fromEntries(Object.entries(changed).map(([k, v]) => [k, v.to])),
        ip,
      });
    });

    return { member: toView(membersRepo.findById(db, id), ctxNow()), warnings };
  }

  /**
   * @param {object} params
   * @param {number} params.id
   * @param {string} params.reason
   * @param {{user:{id:number}}|null} params.auth
   * @param {string|null} [params.ip]
   */
  function archive({ id, reason, auth, ip = null }) {
    const current = membersRepo.findRawById(db, id);
    if (!current) throw AppError.notFound('member');
    if (current.status === 'archived') {
      return { member: toView(membersRepo.findById(db, id), ctxNow()), changed: false };
    }

    const timestamp = isoNow();
    transaction(db, () => {
      membersRepo.setArchived(db, id, { archivedAt: timestamp, reason, updatedAt: timestamp });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'member.archive',
        entity: 'member',
        entityId: id,
        before: { status: 'active' },
        after: { status: 'archived', reason },
        ip,
      });
    });
    return { member: toView(membersRepo.findById(db, id), ctxNow()), changed: true };
  }

  /**
   * @param {object} params
   * @param {number} params.id
   * @param {{user:{id:number}}|null} params.auth
   * @param {string|null} [params.ip]
   */
  function restore({ id, auth, ip = null }) {
    const current = membersRepo.findRawById(db, id);
    if (!current) throw AppError.notFound('member');
    if (current.status === 'active') {
      return { member: toView(membersRepo.findById(db, id), ctxNow()), changed: false };
    }

    const timestamp = isoNow();
    transaction(db, () => {
      membersRepo.setArchived(db, id, { archivedAt: null, reason: null, updatedAt: timestamp });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'member.restore',
        entity: 'member',
        entityId: id,
        before: { status: 'archived' },
        after: { status: 'active' },
        ip,
      });
    });
    return { member: toView(membersRepo.findById(db, id), ctxNow()), changed: true };
  }

  /**
   * @param {Record<string, any>} query
   */
  function list(query = {}) {
    const ctx = ctxNow();
    const windowEnd = addDaysISO(ctx.today, ctx.windowDays);
    const result = membersRepo.search(db, {
      q: query.q ?? '',
      status: query.status ?? 'active',
      expiry: query.expiry ?? 'any',
      sort: query.sort ?? 'code',
      page: query.page ?? 1,
      pageSize: query.page_size ?? 25,
      today: ctx.today,
      windowEnd,
      duesOnly: query.dues === true || query.dues === 'true',
    });

    return {
      data: result.rows.map((row) => toView(row, ctx)),
      meta: {
        page: result.page,
        page_size: result.pageSize,
        total: result.total,
        total_pages: Math.max(Math.ceil(result.total / result.pageSize), 1),
        as_of: ctx.today,
      },
    };
  }

  /** @param {string} q @param {number} [limit] */
  function lookup(q, limit = 6) {
    const ctx = ctxNow();
    const rows = membersRepo.lookup(db, { q, limit });
    return rows.map((row) => toView(row, ctx));
  }

  function nextCode() {
    const suggested = membersRepo.suggestNextCode(db);
    return { suggested, is_free: !membersRepo.findByCode(db, suggested) };
  }

  /** @param {string} code */
  function checkCode(code) {
    const existing = membersRepo.findByCode(db, String(code).trim());
    return {
      code,
      available: !existing,
      existing: existing ? { id: existing.id, member_code: existing.member_code, name: existing.name } : null,
    };
  }

  function counts() {
    const ctx = ctxNow();
    return membersRepo.counts(db, { today: ctx.today, windowEnd: addDaysISO(ctx.today, ctx.windowDays) });
  }

  return { create, get, update, archive, restore, list, lookup, nextCode, checkCode, counts, toView, ctxNow };
}

