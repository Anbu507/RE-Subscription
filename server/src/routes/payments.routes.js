/**
 * Payments routes (Phase 4): record, list, receipt, void, daily cash-up.
 */
import { Router } from 'express';
import { isValidISODate } from '../domain/dates.js';
import {
  bodyOf,
  idParam,
  paymentsQuerySchema,
  queryOf,
  recordPaymentSchema,
  voidPaymentSchema,
} from '../lib/validation.js';
import { requireCapability } from '../middleware/auth.js';

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/payments.service.js').createPaymentsService>} deps.paymentsService
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 */
export function createPaymentsRouter({ paymentsService, clientIp }) {
  const router = Router();

  router.get('/', requireCapability('payments.read'), (req, res) => {
    const query = queryOf(paymentsQuerySchema, req);
    const result = paymentsService.list({
      from: query.from,
      to: query.to,
      method: query.method,
      memberId: query.member_id,
      includeVoided: query.include_voided === 'true',
      page: query.page,
      pageSize: query.page_size,
    });
    res.json({ data: result.rows, meta: result.meta });
  });

  // Registered before /:id so "daily" is never parsed as an id.
  router.get('/daily', requireCapability('payments.read'), (req, res) => {
    const date = req.query.date === undefined ? undefined : String(req.query.date);
    if (date !== undefined && !isValidISODate(date)) {
      res.status(422).json({
        error: { code: 'VALIDATION_FAILED', message: 'Enter a valid date.', fields: { date: 'Use YYYY-MM-DD.' } },
      });
      return;
    }
    res.json({ data: paymentsService.dailyTotals(date) });
  });

  router.post('/', requireCapability('payments.write'), (req, res) => {
    const input = bodyOf(recordPaymentSchema, req);
    const result = paymentsService.record({
      memberId: input.member_id,
      subscriptionId: input.subscription_id ?? null,
      amountPaise: input.amount_paise,
      method: input.method,
      paidOn: input.paid_on ?? null,
      reference: input.reference ?? null,
      notes: input.notes ?? null,
      clientRef: input.client_ref ?? null,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.status(result.replayed ? 200 : 201).json({
      data: { payment: result.payment, receipt: result.receipt },
      ...(result.replayed ? { meta: { replayed: true } } : {}),
    });
  });

  router.get('/:id/receipt', requireCapability('payments.read'), (req, res) => {
    const receipt = paymentsService.getReceipt(idParam(req.params.id));
    if (req.query.format === 'text') {
      res.type('text/plain; charset=utf-8').send(receipt.text);
      return;
    }
    res.json({ data: receipt });
  });

  router.post('/:id/void', requireCapability('payments.void'), (req, res) => {
    const input = bodyOf(voidPaymentSchema, req);
    const result = paymentsService.voidPayment({
      id: idParam(req.params.id),
      reason: input.reason,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.json({ data: { payment: result.payment, receipt: result.receipt } });
  });

  return router;
}
