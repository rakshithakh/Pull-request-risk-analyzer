// One error type for everything we expect to go wrong. The error middleware turns it into JSON.

export class AppError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'AppError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (message, details) => new AppError(400, 'bad_request', message, details);
export const unauthorized = (message = 'Missing or invalid API token') => new AppError(401, 'unauthorized', message);
export const forbidden = (message) => new AppError(403, 'forbidden', message);
export const notFound = (message = 'Not found') => new AppError(404, 'not_found', message);
export const conflict = (message, details) => new AppError(409, 'conflict', message, details);
export const tooManyRequests = (message) => new AppError(429, 'rate_limited', message);
export const upstream = (message, details) => new AppError(502, 'upstream_error', message, details);
export const unavailable = (code, message) => new AppError(503, code, message);
