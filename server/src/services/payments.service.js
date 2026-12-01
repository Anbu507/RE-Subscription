/**
 * Payment service — money received, receipts, and voids.
 *
 * Rules:
 *   - a payment belongs to a member and (normally) to one subscription period;
 *   - the amount may not exceed that period's outstanding balance;
 *   - receipt numbers are gapless and allocated inside the transaction;
 *   - the same client reference can never create two payments (retry-safe);
 *   - a mistake is voided, never deleted, and the receipt number is never reused.
 */
import { AppError } from '../lib/errors.js';
import { buildReceipt } from '../lib/receipt.js';
import { todayISO } from '../domain/dates.js';
import { transaction } from '../db/index.js';
import * as membersRepo from '../repositories/members.repo.js';
import * as paymentsRepo from '../repositories/payments.repo.js';
import * as settingsRepo from '../repositories/settings.repo.js';
import * as subscriptionsRepo from '../repositories/subscriptions.repo.js';
import { nextReceiptNo } from '../repositories/sequences.repo.js';
import * as audit from './audit.service.js';

/**
 * @param {{db: import('node:sqlite').DatabaseSync, config: object, now: () => Date}} deps
 */
export function createPaymentsService({ db, config, now }) {
  const isoNow = () => now().toISOString();
  const today = () => todayISO({ timeZone: config.timeZone, now: now() });

  function gymProfile() {
    return {
      name: String(settingsRepo.get(db, 'gym.name', 'RE GYM')),
      phone: String(settingsRepo.get(db, 'gym.phone', '') ?? ''),
      address: String(settingsRepo.get(db, 'gym.address', '') ?? ''),
    };
  }

  function receiptPrefix() {
    return String(settingsRepo.get(db, 'receipt.prefix', 'RE') || 'RE');
  }

  /** Build the API receipt for one payment id (used by record and by receipt). */
  function receiptFor(paymentId) {
    const payment = paymentsRepo.findById(db, paymentId);
    if (!payment) throw AppError.notFound('payment');
    const member = membersRepo.findRawById(db, payment.member_id);
    const subscription = payment.subscription_id
      ? subscriptionsRepo.findById(db, payment.subscription_id)
      : subscriptionsRepo.latestForMember(db, payment.member_id);

    if (!subscription) {
      throw new AppError('NOT_FOUND', { message: 'This payment is not linked to a membership, so there is no period to show.' });
    }

    return buildReceipt({
      payment,
      member: member ?? { member_code: payment.member_code, name: payment.member_name, mobile: payment.member_mobile },
      subscription,
      gym: gymProfile(),
      balancePaise: Number(subscription.balance_paise ?? 0),
    });
  }

  /**
   * @param {object} params
   * @param {number} params.memberId
   * @param {number|null} [params.subscriptionId]
   * @param {number} params.amountPaise
   * @param {string} params.method
   * @param {string|null} [params.paidOn]
   * @param {string|null} [params.reference]
   * @param {string|null} [params.notes]
   * @param {string|null} [params.clientRef]
   * @param {{user:{id:number}}|null} params.auth
   * @param {string|null} [params.ip]
   */
  function record({
    memberId,
    subscriptionId = null,
    amountPaise,
    method,
    paidOn = null,
    reference = null,
    notes = null,
    clientRef = null,
    auth,
    ip = null,
  }) {
    const member = membersRepo.findRawById(db, memberId);
    if (!member) throw AppError.notFound('member');
    if (member.status === 'archived') {
      throw new AppError('MEMBER_ARCHIVED', { message: 'This member is archived. Restore the record before taking a payment.' });
    }

    // Retry safety: the same client reference returns the original payment.
    const replay = paymentsRepo.findByClientRef(db, clientRef);
    if (replay) {
      return { payment: replay, receipt: receiptFor(replay.id), replayed: true };
    }

    const subscription = subscriptionId
      ? subscriptionsRepo.findById(db, subscriptionId)
      : subscriptionsRepo.latestForMember(db, memberId);

    if (!subscription) {
      throw AppError.validation({
        subscription_id: 'This member has no membership to pay against. Add a membership first.',
      });
    }
    if (subscription.member_id !== memberId) {
      throw AppError.validation({ subscription_id: 'That membership belongs to a different member.' });
    }
    if (subscription.cancelled_at) throw new AppError('SUBSCRIPTION_CANCELLED');

    if (!Number.isInteger(amountPaise) || amountPaise <= 0) {
      throw new AppError('INVALID_AMOUNT', { fields: { amount_paise: 'Enter an amount greater than zero.' } });
    }

    const remaining = Number(subscription.balance_paise ?? 0);
    if (amountPaise > remaining) {
      throw new AppError('PAYMENT_EXCEEDS_BALANCE', {
        message: `Only ₹${(remaining / 100).toFixed(0)} is outstanding on this period.`,
        details: {
          remaining_paise: remaining,
          total_paise: Number(subscription.total_paise ?? 0),
          paid_paise: Number(subscription.paid_paise ?? 0),
        },
      });
    }

    const paidOnValue = paidOn ?? today();
    const timestamp = isoNow();

    const paymentId = transaction(db, () => {
      const receiptNo = nextReceiptNo(db, { year: paidOnValue.slice(0, 4), prefix: receiptPrefix() });
      const id = paymentsRepo.insert(db, {
        receiptNo,
        memberId,
        subscriptionId: subscription.id,
        amountPaise,
        method,
        paidOn: paidOnValue,
        clientRef,
        reference,
        notes,
        createdAt: timestamp,
        createdBy: auth?.user?.id ?? null,
      });

      audit.record(db, {
        at: timestamp,
        auth,
        action: 'payment.create',
        entity: 'payment',
        entityId: id,
        after: {
          receipt_no: receiptNo,
          amount_paise: amountPaise,
          method,
          subscription_id: subscription.id,
          paid_on: paidOnValue,
        },
        ip,
      });

      return id;
    });

    return { payment: paymentsRepo.findById(db, paymentId), receipt: receiptFor(paymentId) };
  }

  /**
   * @param {{id:number, reason:string, auth:object, ip?:string|null}} params
   */
  function voidPayment({ id, reason, auth, ip = null }) {
    const payment = paymentsRepo.findById(db, id);
    if (!payment) throw AppError.notFound('payment');
    if (payment.voided_at) {
      throw new AppError('VALIDATION_FAILED', { message: 'This payment is already voided.' });
    }

    const timestamp = isoNow();
    transaction(db, () => {
      paymentsRepo.voidPayment(db, id, { voidedAt: timestamp, reason });
      audit.record(db, {
        at: timestamp,
        auth,
        action: 'payment.void',
        entity: 'payment',
        entityId: id,
        before: { amount_paise: payment.amount_paise, method: payment.method, receipt_no: payment.receipt_no },
        after: { reason },
        ip,
      });
    });

    return { payment: paymentsRepo.findById(db, id), receipt: receiptFor(id) };
  }

  /** @param {number} id */
  function getReceipt(id) {
    return receiptFor(id);
  }

  /** @param {object} filters */
  function list(filters) {
    const result = paymentsRepo.list(db, filters);
    return {
      rows: result.rows.map((row) => ({
        id: row.id,
        receipt_no: row.receipt_no,
        member_id: row.member_id,
        member_code: row.member_code,
        member_name: row.member_name,
        subscription_id: row.subscription_id,
        plan_name: row.plan_name ?? null,
        amount_paise: row.amount_paise,
        method: row.method,
        paid_on: row.paid_on,
        reference: row.reference,
        notes: row.notes,
        voided_at: row.voided_at,
        void_reason: row.void_reason,
        created_at: row.created_at,
      })),
      meta: {
        page: result.page,
        page_size: result.pageSize,
        total: result.total,
        total_paise: result.amountPaise,
        total_pages: Math.max(Math.ceil(result.total / result.pageSize), 1),
      },
    };
  }

  /** @param {number} memberId */
  function listForMember(memberId) {
    return paymentsRepo.listByMember(db, memberId).map((row) => ({
      id: row.id,
      receipt_no: row.receipt_no,
      subscription_id: row.subscription_id,
      plan_name: row.plan_name ?? null,
      amount_paise: row.amount_paise,
      method: row.method,
      paid_on: row.paid_on,
      reference: row.reference,
      notes: row.notes,
      voided_at: row.voided_at,
      void_reason: row.void_reason,
      created_at: row.created_at,
    }));
  }

  /** Today's cash-up, used by the payments screen and the dashboard. */
  function dailyTotals(dateISO = today()) {
    const rows = db
      .prepare(`
        SELECT method, COUNT(*) AS count, COALESCE(SUM(amount_paise), 0) AS amount_paise
        FROM payments
        WHERE paid_on = ? AND voided_at IS NULL
        GROUP BY method
      `)
      .all(dateISO);

    const byMethod = rows.map((row) => ({
      method: row.method,
      count: Number(row.count),
      amount_paise: Number(row.amount_paise),
    }));

    return {
      date: dateISO,
      total_paise: byMethod.reduce((sum, row) => sum + row.amount_paise, 0),
      count: byMethod.reduce((sum, row) => sum + row.count, 0),
      by_method: byMethod,
    };
  }

  return { record, voidPayment, getReceipt, list, listForMember, dailyTotals, receiptFor, today };
}
