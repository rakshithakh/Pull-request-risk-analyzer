// Sign in with GitHub. Sign-up and sign-in are the same step: the first successful sign-in creates the user.
import { randomBytes } from 'node:crypto';
import express from 'express';
import { asyncHandler } from '../middleware/index.js';
import { csrfProtect, requireUser } from '../middleware/auth.js';
import { clearCookie, parseCookies, safeEqual, safeNextPath, serializeCookie, signValue, verifySigned } from '../utils/cookies.js';
import { appInfo, presentUser } from '../controllers/userController.js';

const OAUTH_COOKIE = 'prr_oauth';

export function createAuthRouter({ config, authService, logger }) {
  const router = express.Router();
  const github = config.auth.mode === 'github';
  const cookieOpts = (extra = {}) => ({ secure: config.auth.cookieSecure, sameSite: 'Lax', httpOnly: true, path: '/', ...extra });

  // The browser asks this on every page load: who am I, and what is my CSRF token?
  router.get('/session', (req, res) => {
    res.set('Cache-Control', 'no-store');
    res.json({ data: {
      mode: config.auth.mode,
      authenticated: github ? Boolean(req.user) : true,
      user: req.user ? presentUser(req.user) : null,
      csrfToken: req.session?.csrfToken || null,
      app: github ? appInfo(config) : null,
    } });
  });

  if (!github) return router;

  // Step 1: send the browser to GitHub. A random "state" value (kept in a signed cookie) proves, when GitHub
  // sends the browser back, that THIS browser started the sign-in.
  router.get('/github/login', (req, res) => {
    const state = randomBytes(24).toString('base64url');
    const next = safeNextPath(req.query.next);
    res.setHeader('Set-Cookie', serializeCookie(OAUTH_COOKIE, signValue(config.auth.sessionSecret, { state, next, exp: Date.now() + 10 * 60 * 1000 }), cookieOpts({ maxAge: 600 })));
    const query = new URLSearchParams({ client_id: config.github.clientId, redirect_uri: `${config.auth.baseUrl}/api/auth/github/callback`, state });
    res.redirect(302, `${config.github.oauthUrl}/login/oauth/authorize?${query}`);
  });

  // Step 2: GitHub sends the browser back here with a one-time code.
  router.get('/github/callback', asyncHandler(async (req, res) => {
    const fail = (code) => { res.setHeader('Set-Cookie', clearCookie(OAUTH_COOKIE, cookieOpts())); return res.redirect(302, `/login?error=${encodeURIComponent(code)}`); };
    if (req.query.error) return fail('access_denied'); // the person pressed "Cancel" on GitHub
    const signed = verifySigned(config.auth.sessionSecret, parseCookies(req.headers.cookie)[OAUTH_COOKIE]);
    const { code, state } = req.query;
    if (!signed || typeof state !== 'string' || typeof code !== 'string' || !safeEqual(state, signed.state) || !(signed.exp > Date.now())) return fail('invalid_state');
    try {
      const login = await authService.completeLogin({ code, userAgent: req.get('user-agent') });
      res.setHeader('Set-Cookie', [
        serializeCookie(config.auth.cookieName, login.sessionToken, cookieOpts({ maxAge: login.maxAgeSeconds })),
        clearCookie(OAUTH_COOKIE, cookieOpts()),
      ]);
      const next = safeNextPath(signed.next);
      const notice = login.warnings.length ? `${next.includes('?') ? '&' : '?'}notice=${login.warnings[0]}` : '';
      return res.redirect(302, `${next}${notice}`);
    } catch (error) {
      logger.warn('sign-in failed', { code: error.code, message: error.message });
      return fail(error.code || 'oauth_failed');
    }
  }));

  // After installing the GitHub App, GitHub sends people to the app's "Setup URL". We never trust the
  // installation_id in that request: we simply sign the person in again, which re-reads their installations from GitHub.
  router.get('/github/setup', (_req, res) => res.redirect(302, '/api/auth/github/login?next=/repositories'));

  router.post('/logout', requireUser, csrfProtect(config), asyncHandler(async (req, res) => {
    const token = parseCookies(req.headers.cookie)[config.auth.cookieName];
    if (token) await authService.logout(token);
    res.setHeader('Set-Cookie', clearCookie(config.auth.cookieName, cookieOpts()));
    res.json({ data: { signedOut: true } });
  }));

  router.post('/logout-all', requireUser, csrfProtect(config), asyncHandler(async (req, res) => {
    const closed = await authService.logoutEverywhere(req.user.id);
    res.setHeader('Set-Cookie', clearCookie(config.auth.cookieName, cookieOpts()));
    res.json({ data: { signedOut: true, sessionsClosed: closed } });
  }));

  return router;
}
