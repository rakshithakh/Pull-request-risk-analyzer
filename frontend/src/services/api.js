// The only place that talks to the backend. Components call these functions and never use fetch directly.
export const API_BASE = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');
const BASE = API_BASE;

// In multi-user mode the server gives us a CSRF token with the session; every state-changing request sends it back.
let csrfToken = '';
export const setCsrfToken = (token) => { csrfToken = token || ''; };
const TOKEN_KEY = 'prr_token';

// The API token lives in sessionStorage (cleared when the tab closes). It is typed in by the user
// on the Settings page, so it is never part of the JavaScript bundle.
export const getToken = () => globalThis.sessionStorage?.getItem(TOKEN_KEY) || '';
export function setToken(token) {
  if (token) globalThis.sessionStorage?.setItem(TOKEN_KEY, token);
  else globalThis.sessionStorage?.removeItem(TOKEN_KEY);
}

export class ApiError extends Error {
  constructor(status, code, message, details, requestId) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
    this.requestId = requestId;
  }
}

// Turn an ApiError (or any error) into a sentence a person can act on.
export function describeError(err) {
  if (!(err instanceof ApiError)) return err?.message || 'Something went wrong.';
  if (err.code === 'unauthorized') return 'You need to sign in (or, in single-user mode, add the API token on the Settings page).';
  if (err.code === 'reauth_required') return 'Please reconnect GitHub to confirm you still have access, then try again.';
  if (err.code === 'network_error') return err.message;
  if (err.code === 'github_rate_limited') {
    const wait = err.details?.retryAfterSeconds ? ` Try again in about ${err.details.retryAfterSeconds} seconds.` : '';
    return `GitHub's rate limit was reached.${wait}`;
  }
  if (err.code === 'github_not_configured') return 'GitHub is not configured on the backend. Use demo mode, or add a GITHUB_TOKEN.';
  return err.message;
}

async function request(method, path, body) {
  const token = getToken();
  let res;
  try {
    res = await fetch(`${BASE}/api${path}`, {
      method,
      credentials: BASE ? 'include' : 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(csrfToken && method !== 'GET' ? { 'X-CSRF-Token': csrfToken } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network_error', 'Cannot reach the backend. Check that it is running and that VITE_API_URL is correct.');
  }
  const text = await res.text();
  let json = null;
  try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) {
    const e = json?.error;
    if (res.status === 401 && e?.code === 'unauthorized') globalThis.dispatchEvent?.(new Event('prr:unauthorized'));
    throw new ApiError(res.status, e?.code || 'http_error', e?.message || `The request failed (HTTP ${res.status})`, e?.details, e?.requestId);
  }
  return json;
}

const qs = (params = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v !== undefined && v !== ''));
  return q.toString() ? `?${q}` : '';
};

export const api = {
  health: () => request('GET', '/health'),
  session: () => request('GET', '/auth/session'),
  me: () => request('GET', '/me'),
  logout: () => request('POST', '/auth/logout'),
  logoutAll: () => request('POST', '/auth/logout-all'),
  repositories: () => request('GET', '/repositories'),
  pulls: (owner, repo, installationId) => request('GET', `/repositories/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls?installationId=${installationId}`),
  settings: () => request('GET', '/settings'),
  githubStatus: () => request('GET', '/integrations/github'),
  stats: () => request('GET', '/stats'),
  riskModel: () => request('GET', '/risk-model'),
  demoFixtures: () => request('GET', '/demo/fixtures'),
  startDemo: (fixtureId) => request('POST', '/demo/analyses', { fixtureId }),
  startAnalysis: (body) => request('POST', '/analyses', body),
  listAnalyses: (params) => request('GET', `/analyses${qs(params)}`),
  getAnalysis: (id) => request('GET', `/analyses/${id}`),
  getSteps: (id) => request('GET', `/analyses/${id}/steps`),
  getFindings: (id) => request('GET', `/analyses/${id}/findings`),
  getReport: (id, format) => request('GET', `/analyses/${id}/report?format=${format}`),
  reviewFinding: (id, body) => request('PATCH', `/findings/${id}`, body),
  publish: (id, body) => request('POST', `/analyses/${id}/publish`, body),
};
