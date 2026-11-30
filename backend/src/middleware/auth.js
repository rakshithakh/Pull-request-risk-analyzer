// Session handling for AUTH_MODE=github.
import { forbidden, unauthorized } from '../utils/errors.js';
import { parseCookies, safeEqual } from '../utils/cookies.js';
import { requireToken } from './index.js';

// Reads the session cookie (if any) and sets req.user / req.session. Never fails the request by itself.
export function attachSession({ config, authService }) {
  return async (req, _res, next) => {
    if (config.auth.mode !== 'github') return next();
    const token = parseCookies(req.headers.cookie)[config.auth.cookieName];
    if (!token) return next();
    try {
      const found = await authService.authenticate(token);
      if (found) { req.user = found.user; req.session = found.session; }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

// Who may use the API: in multi-user mode a signed-in user, otherwise the single shared token (if set).
export function requireAccess(config) {
  if (config.auth.mode !== 'github') return requireToken(config);
  return (req, _res, next) => (req.user ? next() : next(unauthorized('Sign in with GitHub to continue')));
}

export const requireUser = (req, _res, next) => (req.user ? next() : next(unauthorized('Sign in with GitHub to continue')));

const SAFE = new Set(['GET', 'HEAD', 'OPTIONS']);

// Cross-site request forgery protection for cookie sessions. Every request that changes anything must
// carry the session's CSRF token in a header (a page on another site cannot read it), and, when the browser
// sends an Origin header, that origin must be one of ours.
export function csrfProtect(config) {
  const allowed = new Set([...config.corsOrigins]);
  if (config.auth.baseUrl) allowed.add(new URL(config.auth.baseUrl).origin);
  return (req, _res, next) => {
    if (config.auth.mode !== 'github' || SAFE.has(req.method)) return next();
    if (!req.session) return next(unauthorized('Sign in with GitHub to continue'));
    const sent = req.get('x-csrf-token');
    if (!sent || !safeEqual(sent, req.session.csrfToken)) return next(forbidden('Missing or invalid CSRF token'));
    const origin = req.get('origin');
    if (origin && !allowed.has(origin)) return next(forbidden('This request came from an origin that is not allowed'));
    return next();
  };
}
