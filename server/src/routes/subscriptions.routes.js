/**
 * Renewals and subscriptions routes (Phase 4).
 *
 * - the expiring/expired queue the counter works from
 * - cancelling a period (owner only; money is never touched)
 *
 * Assigning or renewing a membership lives under /members/:id/subscriptions,
 * because it is always about one member, and a member's period history is returned
 * with their profile.
 */
import { Router } from 'express';
import { bodyOf, cancelSubscriptionSchema, idParam, queryOf, queueQuerySchema } from '../lib/validation.js';
import { requireCapability } from '../middleware/auth.js';

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/subscriptions.service.js').createSubscriptionsService>} deps.subscriptionsService
 */
export function createRenewalsRouter({ subscriptionsService }) {
  const router = Router();

  router.get('/queue', requireCapability('subscriptions.write'), (req, res) => {
    const query = queryOf(queueQuerySchema, req);
    res.json({ data: subscriptionsService.queue({ limit: query.limit }) });
  });

  return router;
}

/**
 * @param {object} deps
 * @param {ReturnType<typeof import('../services/subscriptions.service.js').createSubscriptionsService>} deps.subscriptionsService
 * @param {(req: import('express').Request) => string|null} deps.clientIp
 */
export function createSubscriptionsRouter({ subscriptionsService, clientIp }) {
  const router = Router();

  router.post('/:id/cancel', requireCapability('subscriptions.cancel'), (req, res) => {
    const input = bodyOf(cancelSubscriptionSchema, req);
    const result = subscriptionsService.cancel({
      id: idParam(req.params.id),
      reason: input.reason,
      auth: req.auth,
      ip: clientIp(req),
    });
    res.json({ data: result.subscription });
  });

  return router;
}
