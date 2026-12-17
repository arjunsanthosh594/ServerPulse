import { UpstreamAgentError } from '../services/agentClient.js';

/**
 * Wrap async route handlers so rejected promises forward cleanly to errorMiddleware.
 */
export function asyncHandler(fn) {
  return function wrappedHandler(req, res, next) {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * Build a sanitized JSON error payload matching the standard ServerPulse envelope.
 */
export function sendErrorResponse(res, { statusCode, code, message, appVersion }) {
  return res.status(statusCode).json({
    success: false,
    error: {
      code,
      message,
    },
    meta: {
      appVersion,
      agentConnected: statusCode !== 503 && statusCode !== 504,
      timestamp: new Date().toISOString(),
    },
  });
}

/**
 * Express 404 handler for unknown /api/* routes.
 */
export function createApiNotFoundHandler(appVersion) {
  return function apiNotFoundHandler(_req, res) {
    return sendErrorResponse(res, {
      statusCode: 404,
      code: 'NOT_FOUND',
      message: 'Requested API endpoint does not exist.',
      appVersion,
    });
  };
}

/**
 * Centralized Express error-handling middleware.
 * Ensures internal URLs, credentials, environment variables, and stack traces never leak.
 */
export function createErrorHandler(appVersion) {
  // eslint-disable-next-line no-unused-vars
  return function errorHandler(err, _req, res, _next) {
    if (err instanceof UpstreamAgentError) {
      return sendErrorResponse(res, {
        statusCode: err.statusCode,
        code: err.code,
        message: err.message,
        appVersion,
      });
    }

    if (err && err.type === 'entity.parse.failed') {
      return sendErrorResponse(res, {
        statusCode: 400,
        code: 'INVALID_JSON',
        message: 'Malformed JSON request body.',
        appVersion,
      });
    }

    return sendErrorResponse(res, {
      statusCode: 500,
      code: 'INTERNAL_ERROR',
      message: 'An unexpected server error occurred.',
      appVersion,
    });
  };
}
