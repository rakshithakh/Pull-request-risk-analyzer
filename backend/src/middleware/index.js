import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import rateLimit from 'express-rate-limit';
import { AppError, notFound, tooManyRequests, unauthorized } from '../utils/errors.js';

// Adds an ID to every request (so you can find it in the logs) and logs one line per request.
export function requestContext(logger) {
  return (req, res, next) => {
    req.id = randomUUID().slice(0, 12);
    res.setHeader('X-Request-Id', req.id);
    const start = Date.now();
    res.on('finish', () => {
      if (req.path === '/api/health') return;
      logger.info('request', { requestId: req.id, method: req.method, path: req.path, status: res.statusCode, ms: Date.now() - start });
    });
    next();
  };
}

const digest = (text) => createHash('sha256').update(text).digest();

// A single shared API token, sent as "Authorization: Bearer <token>".
// Hashing first makes both sides the same length, so the comparison runs in constant time.
export function requireToken(config) {
  return (req, _res, next) => {
    if (!config.apiToken) return next(); // development convenience; production refuses to start without a token
    const match = /^Bearer (.+)$/.exec(req.get('authorization') || '');
    if (!match || !timingSafeEqual(digest(match[1]), digest(config.apiToken))) return next(unauthorized());
    return next();
  };
}

export function createLimiters(config) {
  const make = (windowMs, limit, message) => rateLimit({
    windowMs, limit, standardHeaders: 'draft-7', legacyHeaders: false,
    handler: (_req, _res, next) => next(tooManyRequests(message)),
  });
  return {
    general: make(60 * 1000, config.rateLimit.perMinute, 'Too many requests. Please slow down.'),
    analyze: make(60 * 60 * 1000, config.rateLimit.analyzePerHour, 'Too many analyses started. Try again later.'),
  };
}

export const asyncHandler = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

export const notFoundHandler = (req, _res, next) => next(notFound(`Route ${req.method} ${req.path} not found`));

// Every error becomes the same JSON shape. Unexpected errors never leak internal details.
export function errorHandler(logger) {
  return (err, req, res, _next) => {
    let status = 500;
    let code = 'internal_error';
    let message = 'Something went wrong on the server';
    let details;
    if (err instanceof AppError) {
      ({ status, code, message, details } = err);
    } else if (err?.type === 'entity.parse.failed') {
      status = 400; code = 'bad_request'; message = 'The request body is not valid JSON';
    } else if (err?.type === 'entity.too.large') {
      status = 413; code = 'payload_too_large'; message = 'The request body is too large';
    } else {
      logger.error('unhandled error', { requestId: req.id, error: err });
    }
    res.status(status).json({ error: { code, message, details, requestId: req.id } });
  };
}
