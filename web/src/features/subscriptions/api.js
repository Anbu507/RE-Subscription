import { api } from '../../lib/api.js';

/** Assigning and renewing memberships. */
export const subscriptionsApi = {
  /** Everything the renewal dialog needs: suggested dates, dues, plans. */
  defaults: (memberId) => api.get(`/members/${memberId}/renewal-defaults`).then((response) => response.data),

  /** Assign or renew; the payment travels in the same request. */
  create: (memberId, payload) => api.post(`/members/${memberId}/subscriptions`, payload),

  history: (memberId) => api.get(`/members/${memberId}/subscriptions`).then((response) => response.data),

  queue: () => api.get('/renewals/queue').then((response) => response.data),

  cancel: (id, reason) => api.post(`/subscriptions/${id}/cancel`, { reason }).then((response) => response.data),
};
