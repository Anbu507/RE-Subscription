/**
 * The only place that talks HTTP.
 *
 * - one error type with the backend's contract (code / message / fields / details);
 * - a single hook for "session expired";
 * - no component ever builds a URL or a header by hand.
 */

const API_BASE = '/api/v1';

export class ApiError extends Error {
  /**
   * @param {object} params
   * @param {string} [params.code]
   * @param {string} [params.message]
   * @param {Record<string,string>} [params.fields]
   * @param {Record<string,unknown>} [params.details]
   * @param {number} [params.status]
   * @param {string} [params.requestId]
   */
  constructor({ code = 'UNKNOWN', message = 'Something went wrong.', fields, details, status = 0, requestId } = {}) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.fields = fields ?? null;
    this.details = details ?? null;
    this.status = status;
    this.requestId = requestId ?? null;
  }

  /** True when the server rejected the input and named the fields. */
  get isValidation() {
    return this.code === 'VALIDATION_FAILED' && Boolean(this.fields);
  }
}

/** @type {null | (() => void)} */
let unauthorizedHandler = null;

/** Registered once by the auth provider. */
export function setUnauthorizedHandler(handler) {
  unauthorizedHandler = handler;
}

function buildUrl(path, query) {
  const url = new URL(`${API_BASE}${path}`, window.location.origin);
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value === undefined || value === null || value === '') continue;
      url.searchParams.set(key, String(value));
    }
  }
  return url;
}

/**
 * @param {string} path
 * @param {object} [options]
 * @param {'GET'|'POST'|'PATCH'|'DELETE'} [options.method]
 * @param {unknown} [options.body]
 * @param {Record<string, unknown>} [options.query]
 * @param {AbortSignal} [options.signal]
 */
export async function apiFetch(path, { method = 'GET', body, query, signal } = {}) {
  /** @type {Record<string,string>} */
  const headers = { accept: 'application/json' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  // Required by the backend's CSRF guard; browsers cannot set it cross-origin
  // without a preflight, which we never allow.
  if (method !== 'GET') headers['x-requested-with'] = 'XMLHttpRequest';

  let response;
  try {
    response = await fetch(buildUrl(path, query), {
      method,
      headers,
      credentials: 'same-origin',
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error?.name === 'AbortError') throw error;
    throw new ApiError({
      code: 'NETWORK',
      message: 'Cannot reach the server. Check your connection and try again.',
      status: 0,
    });
  }

  const text = await response.text();
  let payload = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const error = payload?.error ?? {};
    if (response.status === 401 && error.code === 'UNAUTHENTICATED') {
      unauthorizedHandler?.();
    }
    throw new ApiError({ ...error, status: response.status });
  }

  return payload;
}

/** Convenience wrappers so feature modules read like a sentence. */
export const api = {
  get: (path, options) => apiFetch(path, { ...options, method: 'GET' }),
  post: (path, body, options) => apiFetch(path, { ...options, method: 'POST', body }),
  patch: (path, body, options) => apiFetch(path, { ...options, method: 'PATCH', body }),
  delete: (path, options) => apiFetch(path, { ...options, method: 'DELETE' }),
};
