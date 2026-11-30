// GitHub sign-in (sign-up and sign-in are one step) and server-side sessions.
//
// Flow: the browser is sent to GitHub, GitHub sends it back with a one-time `code`, we exchange the code
// for the user's GitHub token, read the profile and the installations of OUR GitHub App that the user can
// access, store those, create a session, and then THROW THE GITHUB TOKEN AWAY. It is never stored.
import { randomBytes, createHash } from 'node:crypto';
import { AppError } from '../utils/errors.js';

export const hashToken = (token) => createHash('sha256').update(token).digest('hex');

export function createAuthService({ config, store, logger, fetchImpl = globalThis.fetch }) {
  const ttlMs = config.auth.sessionTtlHours * 3600 * 1000;
  const redirectUri = `${config.auth.baseUrl}/api/auth/github/callback`;

  async function call(url, init = {}) {
    try {
      return await fetchImpl(url, { ...init, signal: AbortSignal.timeout(15000) });
    } catch {
      throw new AppError(502, 'github_unreachable', 'Could not reach GitHub to complete sign-in');
    }
  }

    async function exchangeCode(code) {
    const res = await call(`${config.github.oauthUrl}/login/oauth/access_token`, {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'User-Agent': 'pr-risk-analyzer' },
      body: JSON.stringify({ client_id: config.github.clientId, client_secret: config.github.clientSecret, code, redirect_uri: redirectUri }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      // GitHub says WHY in "error". We log that reason (never the secret) so the cause is visible.
      const reason = String(body.error || `HTTP ${res.status}`).slice(0, 80);
      const detail = String(body.error_description || '').slice(0, 300);
      const hints = {
        redirect_uri_mismatch: 'The callback URL in the GitHub App must be exactly BASE_URL + /api/auth/github/callback.',
        incorrect_client_credentials: 'GITHUB_CLIENT_ID or GITHUB_CLIENT_SECRET is wrong. Use the App page values (Client ID, and a Client secret you generated).',
        bad_verification_code: 'The sign-in code expired or was already used. Start again from the sign-in button (do not reload the callback page).',
      };
      logger.warn('GitHub refused the sign-in code', { githubError: reason, githubDescription: detail, status: res.status, hint: hints[reason] || 'See GitHub error above.' });
      throw new AppError(401, 'oauth_failed', `GitHub did not accept the sign-in (${reason})`);
    }
    return body.access_token;
  }

  async function getJson(path, token) {
    const res = await call(`${config.github.apiUrl}${path}`, {
      headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'pr-risk-analyzer' },
    });
    if (!res.ok) {
      // GitHub explains refusals in the response body. Keep that text (it contains no secrets) so the cause is visible.
      const detail = await res.json().then((b) => String(b?.message || '')).catch(() => '');
      const where = path.split('?')[0];
      logger.warn('GitHub rejected a sign-in request', { path: where, status: res.status, githubMessage: detail });
      throw Object.assign(new AppError(401, 'oauth_failed', `GitHub rejected the request for ${where} (HTTP ${res.status})${detail ? `: ${detail}` : ''}`), { githubStatus: res.status, where });
    }
    return res.json();
  }

  // Lists the installations of OUR GitHub App that this user may use. GitHub only answers this for a user token
  // that was issued to a GitHub App. A token from an OAuth App (or another app) gets HTTP 403.
  async function fetchInstallations(token) {
    const out = [];
    for (let page = 1; page <= 5; page += 1) {
      const data = await getJson(`/user/installations?per_page=100&page=${page}`, token);
      out.push(...(data.installations || []));
      if ((data.installations || []).length < 100) break;
    }
    return out;
  }

  async function completeLogin({ code, userAgent }) {
    const token = await exchangeCode(code);
    const profile = await getJson('/user', token);
    if (!profile?.id || !profile?.login) throw new AppError(401, 'oauth_failed', 'GitHub returned no user profile');
    // This is GitHub's own answer to "what may this user use?". If GitHub refuses (403/404), we still sign the
    // person in, but with ZERO installations (fail closed: they can use demo mode and nothing else) and we tell
    // them why, instead of leaving them stuck on the login page.
    let installs = [];
    const warnings = [];
    try {
      installs = await fetchInstallations(token);
    } catch (error) {
      if (error.githubStatus === 403 || error.githubStatus === 404) {
        warnings.push('installations_unavailable');
        logger.warn('signed in without installations: GitHub refused /user/installations. Is GITHUB_CLIENT_ID the GitHub App\'s client ID (not an OAuth App\'s)?', { status: error.githubStatus });
      } else {
        throw error;
      }
    }
    // From here on the GitHub token is not needed and is never stored.
    const user = await store.upsertUser({ githubUserId: profile.id, login: profile.login, name: profile.name, avatarUrl: profile.avatar_url });
    await store.syncUserInstallations(user.id, installs.map((i) => ({
      id: Number(i.id), accountLogin: i.account?.login || '', accountType: i.account?.type, repositorySelection: i.repository_selection, suspendedAt: i.suspended_at || null,
    })));
    const sessionToken = randomBytes(32).toString('base64url');
    const csrfToken = randomBytes(24).toString('base64url');
    await store.createSession({ idHash: hashToken(sessionToken), userId: user.id, csrfToken, userAgent: String(userAgent || '').slice(0, 300), expiresAt: new Date(Date.now() + ttlMs) });
    store.deleteExpiredSessions().catch((error) => logger.warn('could not clean expired sessions', { error }));
    logger.info('user signed in', { userId: user.id, login: user.login, installations: installs.length });
    return { user, sessionToken, csrfToken, maxAgeSeconds: ttlMs / 1000, warnings };
  }

  // Look up a session from the cookie value. Returns null for anything missing, unknown or expired.
  async function authenticate(sessionToken) {
    if (typeof sessionToken !== 'string' || sessionToken.length < 20 || sessionToken.length > 200) return null;
    const row = await store.getSession(hashToken(sessionToken));
    if (!row) return null;
    if (new Date(row.expiresAt).getTime() <= Date.now()) { await store.deleteSession(row.idHash); return null; }
    if (Date.now() - new Date(row.lastSeenAt).getTime() > 60_000) store.touchSession(row.idHash).catch(() => {});
    return {
      user: { id: row.userId, githubUserId: Number(row.githubUserId), login: row.login, name: row.name, avatarUrl: row.avatarUrl, createdAt: row.userCreatedAt },
      session: { idHash: row.idHash, csrfToken: row.csrfToken, createdAt: row.sessionCreatedAt, expiresAt: row.expiresAt },
    };
  }

  return {
    completeLogin, authenticate,
    logout: (sessionToken) => store.deleteSession(hashToken(sessionToken)),
    logoutEverywhere: (userId) => store.deleteUserSessions(userId),
  };
}
