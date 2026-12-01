/**
 * Subscription service — assigning and renewing memberships.
 *
 * The rules encoded here are the owner's, learned from the legacy app and the
 * workflow document:
 *   - expiry = start + calendar months (clamped), then custom days; inclusive end
 *   - renewal starts the day after the current expiry, or today if it lapsed
 *   - a renewal is a NEW row chained to the previous one; nothing is overwritten
 *   - the ₹500 admission fee is charged once per member, ever
 *   - periods may not overlap, unless the owner explicitly overrides (audited)
 *   - subscription + payment + receipt are written in one transaction
 */
import { AppError } from '../lib/errors.js';
import { buildReceipt } from '../lib/receipt.js';
import { addDaysISO, diffDaysISO, endDateFor, renewalStartDate, todayISO } from '../domain/dates.js';
import { transaction } from '../db/index.js';
import * as membersRepo from '../repositories/members.repo.js';
import * as paymentsRepo from '../repositories/payments.repo.js';
import * as plansRepo from '../repositories/plans.repo.js';
import * as settingsRepo from '../repositories/settings.repo.js';
import * as subscriptionsRepo from '../repositories/subscriptions.repo.js';
import { nextReceiptNo } from '../repositories/sequences.repo.js';
import * as audit from './audit.service.js';

const MAX_MONTHS = 120;
const MAX_DAYS = 3650;

/**
 * @param {{db: import('node:sqlite').DatabaseSync, config: object, now: () => Date}} deps
 */
export function createSubscriptionsService({ db, config, now }) {
  const isoNow = () => now().toISOString();
  const today = () => todayISO({ timeZone: config.timeZone, now: now() });

  function gymProfile() {
    return {
      name: String(settingsRepo.get(db, 'gym.name', 'RE GYM')),
      phone: String(settingsRepo.get(db, 'gym.phone', '') ?? ''),
      address: String(settingsRepo.get(db, 'gym.address', '') ?? ''),
    };
  }

  function admissionFeeDefault() {
    return Number(settingsRepo.get(db, 'billing.admission_fee_paise', 50_000)) || 0;
  }

  function receiptPrefix() {
    return String(settingsRepo.get(db, 'receipt.prefix', 'RE') || 'RE');
  }

  function expiringWindowDays() {
    return Number(settingsRepo.get(db, 'membership.expiring_window_days', config.expiringWindowDays)) || 0;
  }

  /** Per-period status for history lists (the member-level status lives elsewhere). */
  function periodStatus(row, todayISOValue) {
    if (row.cancelled_at) return 'cancelled';
    if (row.end_date < todayISOValue) return 'expired';
    if (row.start_date > todayISOValue) return 'scheduled';
    return 'active';
  }

  /**
   * Shape a subscription row for the API.
   * @param {Record<string, any>} row
   * @param {string} todayISOValue
   */
  function toView(row, todayISOValue) {
    if (!row) return null;
    return {
      id: row.id,
      member_id: row.member_id,
      plan_id: row.plan_id,
      plan_code: row.plan_code,
      plan_name: row.plan_name,
      duration_months: row.duration_months,
      duration_days: row.duration_days,
      start_date: row.start_date,
      end_date: row.end_date,
      price_paise: row.price_paise,
      discount_paise: row.discount_paise,
      admission_fee_paise: row.admission_fee_paise,
      total_paise: row.total_paise,
      paid_paise: Number(row.paid_paise ?? 0),
      balance_paise: Number(row.balance_paise ?? 0),
      settlement: row.settlement ?? 'unpaid',
      source: row.source,
      previous_subscription_id: row.previous_subscription_id ?? null,
      cancelled_at: row.cancelled_at ?? null,
      cancel_reason: row.cancel_reason ?? null,
      status: periodStatus(row, todayISOValue),
      created_at: row.created_at,
    };
  }

  /**
   * Resolve the plan or the custom period into a comparable shape.
   * @param {{plan_id?:number, custom?:object}} input
   */
  function resolvePlan(input) {
    if (input.plan_id && input.custom) {
      throw AppError.validation({ plan_id: 'Choose a plan or a custom period, not both.' });
    }

    if (input.plan_id) {
      const plan = plansRepo.findById(db, input.plan_id);
      if (!plan) throw new AppError('NOT_FOUND', { message: 'That plan no longer exists.' });
      if (plan.is_active === 0) throw new AppError('PLAN_RETIRED');
      return {
        planId: plan.id,
        planCode: plan.code,
        planName: plan.name,
        durationMonths: plan.duration_months,
        durationDays: plan.duration_days,
        pricePaise: plan.price_paise,
      };
    }

    const custom = input.custom;
    if (!custom) throw AppError.validation({ plan_id: 'Choose a plan.' });

    const pricePaise = Number(custom.price_paise);
    if (!Number.isInteger(pricePaise) || pricePaise < 0) {
      throw new AppError('INVALID_AMOUNT', { fields: { 'custom.price_paise': 'Enter a whole amount.' } });
    }

    const months = Number(custom.duration_months ?? 0);
    const days = Number(custom.duration_days ?? 0);
    const explicitEnd = custom.end_date ?? null;

    if (!explicitEnd && months === 0 && days === 0) {
      throw AppError.validation({ 'custom.duration_months': 'A custom period needs months, days or an end date.' });
    }
    if (months < 0 || months > MAX_MONTHS) {
      throw AppError.validation({ 'custom.duration_months': `Months must be between 0 and ${MAX_MONTHS}.` });
    }
    if (days < 0 || days > MAX_DAYS) {
      throw AppError.validation({ 'custom.duration_days': `Days must be between 0 and ${MAX_DAYS}.` });
    }

    return {
      planId: null,
      planCode: 'CUSTOM',
      planName: (custom.label || 'Custom period').slice(0, 60),
      durationMonths: months,
      durationDays: days,
      pricePaise,
      explicitEnd,
    };
  }

  /**
   * Validate and insert one subscription (and an optional payment) inside an
   * ALREADY OPEN transaction. The caller owns the transaction boundary.
   *
   * @param {object} params
   * @param {Record<string, any>} params.member      raw member row
   * @param {Record<string, any>} params.input
   * @param {{user:{id:number, role:string}}|null} params.auth
   * @param {string|null} [params.ip]
   * @returns {{subscription:object, payment:object|null, receipt:object|null}}
   */
  function createInTransaction({ member, input, auth, ip = null }) {
    if (member.status === 'archived') {
      throw new AppError('MEMBER_ARCHIVED', {
        message: 'This member is archived. Restore the record before adding a membership.',
      });
    }

    const todayISOValue = today();
    const plan = resolvePlan(input);
    const latest = subscriptionsRepo.latestForMember(db, member.id);

    const startDate = input.start_date ?? renewalStartDate({ currentEndDate: latest?.end_date ?? null, today: todayISOValue }).startDate;

    if (startDate < member.join_date) {
      throw AppError.validation({
        start_date: `The start date cannot be before the join date (${member.join_date}).`,
      });
    }

    // Custom end date: derive the duration so the stored record stays self-describing.
    let durationMonths = plan.durationMonths;
    let durationDays = plan.durationDays;
    let endDate;

    if (plan.explicitEnd) {
      endDate = plan.explicitEnd;
      if (endDate < startDate) {
        throw AppError.validation({ 'custom.end_date': 'The end date cannot be before the start date.' });
      }
      durationMonths = 0;
      durationDays = diffDaysISO(startDate, endDate) + 1;
      if (durationDays > MAX_DAYS) {
        throw AppError.validation({ 'custom.end_date': 'That period is too long.' });
      }
    } else {
      endDate = endDateFor(startDate, { months: durationMonths, days: durationDays });
    }

    // Overlap is a conflict unless the owner explicitly overrides it.
    const overlap = subscriptionsRepo.findOverlap(db, {
      memberId: member.id,
      startDate,
      endDate,
    });
    if (overlap) {
      const allowedByOwner = Boolean(input.override?.allow_overlap) && auth?.user?.role === 'owner';
      if (!allowedByOwner) {
        throw new AppError('PERIOD_OVERLAP', {
          message: `This period overlaps the existing one (${overlap.start_date} to ${overlap.end_date}, ${overlap.plan_name}).`,
          details: {
            conflict: { id: overlap.id, start_date: overlap.start_date, end_date: overlap.end_date, plan_name: overlap.plan_name },
            can_override: auth?.user?.role === 'owner',
          },
        });
      }
      if (!input.override?.reason || String(input.override.reason).trim().length < 3) {
        throw AppError.validation({ 'override.reason': 'Give a reason for the overlapping period.' });
      }
    }

    // Admission fee: once per member, ever.
    const admissionAlreadyCharged = subscriptionsRepo.hasAdmissionFee(db, member.id);
    let admissionFeePaise = input.admission_fee_paise ?? (admissionAlreadyCharged ? 0 : admissionFeeDefault());
    if (admissionAlreadyCharged && admissionFeePaise > 0) {
      throw new AppError('ADMISSION_ALREADY_CHARGED', {
        message: 'The admission fee was already charged for this member.',
        details: { hint: 'Send admission_fee_paise: 0, or omit it.' },
      });
    }
    if (!Number.isInteger(admissionFeePaise) || admissionFeePaise < 0) {
      throw new AppError('INVALID_AMOUNT', { fields: { admission_fee_paise: 'Enter a whole amount.' } });
    }

    const discountPaise = input.discount_paise ?? 0;
    if (!Number.isInteger(discountPaise) || discountPaise < 0) {
      throw new AppError('INVALID_AMOUNT', { fields: { discount_paise: 'Enter a whole amount.' } });
    }
    if (discountPaise > plan.pricePaise) {
      throw AppError.validation({ discount_paise: 'The discount cannot be more than the plan price.' });
    }

    const totalPaise = plan.pricePaise - discountPaise + admissionFeePaise;
    const timestamp = isoNow();

    const subscriptionId = subscriptionsRepo.insert(db, {
      memberId: member.id,
      planId: plan.planId,
      planCode: plan.planCode,
      planName: plan.planName,
      durationMonths,
      durationDays,
      startDate,
      endDate,
      pricePaise: plan.pricePaise,
      discountPaise,
      admissionFeePaise,
      source: latest ? 'renewal' : 'new',
      previousSubscriptionId: latest?.id ?? null,
      notes: input.notes ?? null,
      createdAt: timestamp,
      createdBy: auth?.user?.id ?? null,
    });

    audit.record(db, {
      at: timestamp,
      auth,
      action: 'subscription.create',
      entity: 'subscription',
      entityId: subscriptionId,
      after: {
        member_id: member.id,
        plan: plan.planCode,
        start_date: startDate,
        end_date: endDate,
        total_paise: totalPaise,
        admission_fee_paise: admissionFeePaise,
        discount_paise: discountPaise,
        previous_subscription_id: latest?.id ?? null,
        overlap_override: overlap ? input.override.reason : null,
      },
      ip,
    });

    let payment = null;
    let receipt = null;

    if (input.payment) {
      const amount = input.payment.amount_paise;
      if (!Number.isInteger(amount) || amount <= 0) {
        throw new AppError('INVALID_AMOUNT', { fields: { 'payment.amount_paise': 'Enter an amount greater than zero.' } });
      }
      if (amount > totalPaise) {
        throw new AppError('PAYMENT_EXCEEDS_BALANCE', {
          message: `The amount is more than this period costs (${totalPaise / 100}).`,
          details: { remaining_paise: totalPaise, total_paise: totalPaise, paid_paise: 0 },
        });
      }

      const paidOn = input.payment.paid_on ?? todayISOValue;
      const receiptNo = nextReceiptNo(db, { year: paidOn.slice(0, 4), prefix: receiptPrefix() });

      const paymentId = paymentsRepo.insert(db, {
        receiptNo,
        memberId: member.id,
        subscriptionId,
        amountPaise: amount,
        method: input.payment.method,
        paidOn,
        clientRef: input.payment.client_ref ?? null,
        reference: input.payment.reference ?? null,
        notes: input.payment.notes ?? null,
        createdAt: timestamp,
        createdBy: auth?.user?.id ?? null,
      });

      payment = paymentsRepo.findById(db, paymentId);
      const subscriptionRow = subscriptionsRepo.findById(db, subscriptionId);
      receipt = buildReceipt({
        payment,
        member,
        subscription: subscriptionRow,
        gym: gymProfile(),
        balancePaise: Number(subscriptionRow.balance_paise ?? 0),
      });

      audit.record(db, {
        at: timestamp,
        auth,
        action: 'payment.create',
        entity: 'payment',
        entityId: paymentId,
        after: { receipt_no: receiptNo, amount_paise: amount, method: input.payment.method, subscription_id: subscriptionId },
        ip,
      });
    }

    return {
      subscription: toView(subscriptionsRepo.findById(db, subscriptionId), todayISOValue),
      payment,
      receipt,
    };
  }

  /**
   * Assign or renew a membership, atomically with its payment.
   * @param {{memberId:number, input:object, auth:object, ip?:string|null}} params
   */
  function create({ memberId, input, auth, ip = null }) {
    const member = membersRepo.findRawById(db, memberId);
    if (!member) throw AppError.notFound('member');

    // Idempotent replay: the client sent the same payment reference twice.
    const existingPayment = paymentsRepo.findByClientRef(db, input.payment?.client_ref);
    if (existingPayment) {
      const subscription = existingPayment.subscription_id
        ? subscriptionsRepo.findById(db, existingPayment.subscription_id)
        : null;
      return {
        subscription: subscription ? toView(subscription, today()) : null,
        payment: existingPayment,
        receipt: subscription
          ? buildReceipt({
              payment: existingPayment,
              member,
              subscription,
              gym: gymProfile(),
              balancePaise: Number(subscription.balance_paise ?? 0),
            })
          : null,
        replayed: true,
      };
    }

    return transaction(db, () => createInTransaction({ member, input, auth, ip }));
  }

  /**
   * @param {{id:number, reason:string, auth:object, ip?:string|null}} params
   */
  function cancel({ id, reason, auth, ip = null }) {
    const subscription = subscriptionsRepo.findById(db, id);
    if (!subscription) throw AppError.notFound('subscription');
    if (subscription.cancelled_at) {
      throw new AppError('SUBSCRIPTION_CANCELLED', { message: 'This subscription is already cancelled.' });
    }

    const timestamp = isoNow();
    transaction(db, () => {
      subscriptionsRepo.cancel(db, id, { cancelledAt: timestamp, reason });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'subscription.cancel',
        entity: 'subscription',
        entityId: id,
        before: { start_date: subscription.start_date, end_date: subscription.end_date, plan_name: subscription.plan_name },
        after: { reason },
        ip,
      });
    });

    return { subscription: toView(subscriptionsRepo.findById(db, id), today()) };
  }

  /** @param {{limit?:number}} [params] */
  function queue({ limit = 100 } = {}) {
    const todayISOValue = today();
    const windowEnd = addDaysISO(todayISOValue, expiringWindowDays());
    const rows = subscriptionsRepo.queue(db, { today: todayISOValue, windowEnd, limit });

    const items = rows.map((row) => ({
      subscription_id: row.subscription_id,
      member_id: row.member_id,
      member_code: row.member_code,
      name: row.name,
      mobile: row.mobile,
      plan_code: row.plan_code,
      plan_name: row.plan_name,
      start_date: row.start_date,
      end_date: row.end_date,
      total_paise: row.total_paise,
      balance_paise: Number(row.balance_paise ?? 0),
      days_remaining: diffDaysISO(todayISOValue, row.end_date),
      bucket: row.bucket,
    }));

    return {
      as_of: todayISOValue,
      window_days: expiringWindowDays(),
      counts: {
        expiring: items.filter((item) => item.bucket === 'expiring').length,
        expired: items.filter((item) => item.bucket === 'expired').length,
      },
      expiring: items.filter((item) => item.bucket === 'expiring'),
      expired: items.filter((item) => item.bucket === 'expired'),
    };
  }

  /**
   * Everything the renewal dialog needs, in one call: the suggested start date, the
   * admission-fee state, dues and the member's current period.
   * @param {number} memberId
   */
  function renewalDefaults(memberId) {
    const member = membersRepo.findRawById(db, memberId);
    if (!member) throw AppError.notFound('member');

    const todayISOValue = today();
    const latest = subscriptionsRepo.latestForMember(db, memberId);
    const suggested = renewalStartDate({ currentEndDate: latest?.end_date ?? null, today: todayISOValue });
    const admissionCharged = subscriptionsRepo.hasAdmissionFee(db, memberId);
    const balance = latest ? Number(latest.balance_paise ?? 0) : 0;

    return {
      as_of: todayISOValue,
      member: {
        id: member.id,
        member_code: member.member_code,
        name: member.name,
        mobile: member.mobile,
        status: member.status,
        join_date: member.join_date,
      },
      current: latest ? toView(latest, todayISOValue) : null,
      suggested_start_date: suggested.startDate,
      date_rule: suggested.rule,
      suggested_plan_id: latest?.plan_id ?? null,
      admission_already_charged: admissionCharged,
      admission_fee_paise: admissionCharged ? 0 : admissionFeeDefault(),
      outstanding_paise: balance,
      plans: plansRepo.list(db).map((plan) => ({
        id: plan.id,
        code: plan.code,
        name: plan.name,
        duration_months: plan.duration_months,
        duration_days: plan.duration_days,
        price_paise: plan.price_paise,
      })),
    };
  }

  /** @param {number} memberId */
  function listForMember(memberId) {
    const todayISOValue = today();
    return subscriptionsRepo.listByMember(db, memberId).map((row) => toView(row, todayISOValue));
  }

  return { create, createInTransaction, cancel, queue, renewalDefaults, listForMember, toView, today, gymProfile };
}
