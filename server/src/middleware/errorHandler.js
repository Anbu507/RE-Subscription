/**
 * Error translation. Two rules:
 *   - the client gets a stable `code`, a human sentence, field-level messages and
 *     the request id — never a stack trace, never SQL;
 *   - the server logs the full detail (minus PII) so the request id is enough to
 *     reproduce the failure.
 */
import { AppError, fromSqliteError } from '../lib/errors.js';

/** 404 for unknown API routes, in the same envelope as everything else. */
export function apiNotFound(req, _res, next) {
  next(new AppError('ROUTE_NOT_FOUND', { message: `Unknown endpoint: ${req.method} ${req.originalUrl}` }));
}

/**
 * @param {object} options
 * @param {{error: Function, warn: Function, info: Function, debug: Function}} options.logger
 * @param {{isProduction: boolean}} options.config
 */
export function createErrorHandler({ logger, config }) {
  // eslint-disable-next-line no-unused-vars -- express requires 4 arguments
  return (error, req, res, _next) => {
    if (res.headersSent) return;

    // Body-parser failures (malformed JSON, too large)
    if (error?.type === 'entity.parse.failed') {
      error = new AppError('VALIDATION_FAILED', { message: 'The request body is not valid JSON.' });
    } else if (error?.type === 'entity.too.large') {
      error = new AppError('PAYLOAD_TOO_LARGE');
    }

    // SQLite constraint/trigger failures: translate, never leak the constraint text
    if (!(error instanceof AppError) && typeof error?.errcode === 'number') {
      const translated = fromSqliteError(error);
      if (translated) error = translated;
    }

    const isExpected = error instanceof AppError;
    if (!isExpected) {
      logger.error('unhandled request failure', {
        requestId: req.id,
        method: req.method,
        path: req.path,
        error,
      });
    } else if (error.status >= 500) {
      logger.error('server error', { requestId: req.id, code: error.code, message: error.message });
    } else {
      logger.warn('request rejected', {
        requestId: req.id,
        method: req.method,
        path: req.path,
        code: error.code,
        status: error.status,
      });
    }

    const appError = isExpected
      ? error
      : new AppError('INTERNAL', { message: config.isProduction ? undefined : String(error?.message ?? 'error') });

    res.status(appError.status).json({
      error: {
        code: appError.code,
        message: appError.message,
        ...(appError.fields ? { fields: appError.fields } : {}),
        ...(appError.details ? { details: appError.details } : {}),
        requestId: req.id,
      },
    });
  };
}
