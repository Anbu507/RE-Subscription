import { api } from '../../lib/api.js';

/** Every member/gate call the UI needs, in one place. */
export const membersApi = {
  /** @param {{q?:string, status?:string, expiry?:string, sort?:string, page?:number, page_size?:number, dues?:boolean}} params */
  list: (params) => api.get('/members', { query: params }).then((response) => response),
  get: (id) => api.get(`/members/${id}`).then((response) => response.data),
  create: (body) => api.post('/members', body),
  update: (id, body) => api.patch(`/members/${id}`, body),
  archive: (id, reason) => api.post(`/members/${id}/archive`, { reason }),
  restore: (id) => api.post(`/members/${id}/restore`),
  nextCode: () => api.get('/members/next-code').then((response) => response.data),
  checkCode: (code) => api.get('/members/check-code', { query: { code } }).then((response) => response.data),
  lookup: (q, limit = 6) => api.get('/gate/lookup', { query: { q, limit } }).then((response) => response.data),
};

/** Dashboard summary. */
export const dashboardApi = {
  summary: () => api.get('/dashboard/summary').then((response) => response.data),
};
