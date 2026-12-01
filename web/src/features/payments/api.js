import { api } from '../../lib/api.js';

/** Money received. */
export const paymentsApi = {
  record: (payload) => api.post('/payments', payload),

  list: (params) => api.get('/payments', { query: params }),

  daily: (date) => api.get('/payments/daily', { query: { date } }).then((response) => response.data),

  receipt: (id) => api.get(`/payments/${id}/receipt`).then((response) => response.data),

  voidPayment: (id, reason) => api.post(`/payments/${id}/void`, { reason }).then((response) => response.data),
};

export const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'upi', label: 'UPI' },
  { value: 'card', label: 'Card' },
  { value: 'bank', label: 'Bank transfer' },
  { value: 'other', label: 'Other' },
];

export const METHOD_LABEL = Object.fromEntries(PAYMENT_METHODS.map((method) => [method.value, method.label]));
