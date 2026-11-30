// GitHub REST API client. Uses a personal/fine-grained token, or a GitHub App.
// It handles timeouts, rate limits and retries, and turns every failure into a clear AppError.
import { createSign } from 'node:crypto';
import { AppError, notFound, unavailable } from '../utils/errors.js';

const b64url = (input) => Buffer.from(input).toString('base64url');

// A GitHub App proves who it is with a short-lived JWT signed with its private key.
export function createAppJwt({ appId, privateKey, now = Math.floor(Date.now() / 1000) }) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = b64url(JSON.stringify({ iat: now - 60, exp: now + 540, iss: String(appId) }));
  const signature = createSign('RSA-SHA256').update(`${header}.${payload}`).sign(privateKey, 'base64url');
  return `${header}.${payload}.${signature}`;
}

const encodePath = (p) => p.split('/').map(encodeURIComponent).join('/');
const sleepDefault = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export class GitHubClient {
  constructor({ config, fetchImpl = globalThis.fetch, logger, sleep = sleepDefault }) {
    this.config = config.github;
    this.authMode = config.auth?.mode || 'none';
    this.fetch = fetchImpl;
    this.logger = logger;
    this.sleep = sleep;
    this.installationTokens = new Map(); // "owner/repo" -> { token, expiresAt }
  }

  get method() {
    if (this.config.token) return 'token';
    if (this.config.appId && this.config.appPrivateKey) return 'app';
    return null;
  }

  get configured() { return this.method !== null; }

  // A GitHub App installation token is limited to the repositories that installation was granted.
  async #installationAuth(installationId) {
    const key = `inst:${installationId}`;
    const cached = this.installationTokens.get(key);
    if (cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) return `Bearer ${cached.token}`;
    const jwt = createAppJwt({ appId: this.config.appId, privateKey: this.config.appPrivateKey });
    const res = await this.#send('POST', `/app/installations/${Number(installationId)}/access_tokens`, { auth: `Bearer ${jwt}` });
    this.installationTokens.set(key, { token: res.json.token, expiresAt: Date.parse(res.json.expires_at) });
    return `Bearer ${res.json.token}`;
  }

  async #authHeader(owner, repo, installationId) {
    if (installationId) {
      if (!(this.config.appId && this.config.appPrivateKey)) throw unavailable('github_not_configured', 'GitHub App credentials are not configured.');
      return this.#installationAuth(installationId);
    }
    // In multi-user mode a personal token must never be used: it could reach repositories the user may not use.
    if (this.authMode === 'github') throw unavailable('github_installation_required', 'This request needs a GitHub App installation.');
    if (this.config.token) return `Bearer ${this.config.token}`;
    if (!this.method) throw unavailable('github_not_configured', 'GitHub is not configured. Set GITHUB_TOKEN (or GitHub App settings), or use demo mode.');
    const key = `${owner}/${repo}`;
    const cached = this.installationTokens.get(key);
    if (cached && cached.expiresAt - Date.now() > 5 * 60 * 1000) return `Bearer ${cached.token}`;
    const jwt = createAppJwt({ appId: this.config.appId, privateKey: this.config.appPrivateKey });
    const installation = await this.#send('GET', `/repos/${owner}/${repo}/installation`, { auth: `Bearer ${jwt}` });
    const tokenResponse = await this.#send('POST', `/app/installations/${installation.json.id}/access_tokens`, { auth: `Bearer ${jwt}` });
    this.installationTokens.set(key, { token: tokenResponse.json.token, expiresAt: Date.parse(tokenResponse.json.expires_at) });
    return `Bearer ${tokenResponse.json.token}`;
  }

  // Low-level request with timeout, retry and error mapping.
  async #send(method, path, { auth, body, accept = 'application/vnd.github+json', raw = false } = {}) {
    const url = `${this.config.apiUrl}${path}`;
    const retryable = method === 'GET';
    for (let attempt = 0; ; attempt += 1) {
      let res;
      try {
        res = await this.fetch(url, {
          method,
          headers: {
            Accept: accept, Authorization: auth, 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'pr-risk-analyzer',
            ...(body ? { 'Content-Type': 'application/json' } : {}),
          },
          body: body ? JSON.stringify(body) : undefined,
          signal: AbortSignal.timeout(this.config.requestTimeoutMs),
        });
      } catch (err) {
        if (retryable && attempt < 2) { await this.sleep(300 * (attempt + 1)); continue; }
        throw new AppError(502, 'github_unreachable', `Could not reach GitHub: ${err.name === 'TimeoutError' ? 'request timed out' : err.message}`);
      }

      if (res.status >= 500 && retryable && attempt < 2) { await this.sleep(300 * (attempt + 1)); continue; }

      const rateRemaining = res.headers.get('x-ratelimit-remaining');
      const retryAfter = Number(res.headers.get('retry-after'));
      const limited = res.status === 429 || (res.status === 403 && (rateRemaining === '0' || Number.isFinite(retryAfter) && retryAfter > 0));
      if (limited) {
        if (Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 3 && attempt < 1) { await this.sleep(retryAfter * 1000); continue; }
        const reset = Number(res.headers.get('x-ratelimit-reset'));
        throw new AppError(429, 'github_rate_limited', 'GitHub rate limit reached. Try again later.', {
          retryAfterSeconds: Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : undefined,
          resetAt: Number.isFinite(reset) && reset > 0 ? new Date(reset * 1000).toISOString() : undefined,
        });
      }
      if (res.status === 401) throw new AppError(502, 'github_auth_failed', 'GitHub rejected the configured credentials');
      if (res.status === 403) throw new AppError(403, 'github_forbidden', 'The GitHub credentials do not have permission for this action');
      if (res.status === 404) throw notFound('Repository, pull request or file not found on GitHub (or the token cannot see it)');
      if (res.status === 422) {
        const detail = await res.text().catch(() => '');
        throw new AppError(422, 'github_unprocessable', `GitHub could not process the request: ${detail.slice(0, 200)}`);
      }
      if (!res.ok) throw new AppError(502, 'github_error', `GitHub returned HTTP ${res.status}`);

      if (raw) return { res };
      return { res, json: res.status === 204 ? null : await res.json() };
    }
  }

  async getPullRequest(owner, repo, number, { installationId } = {}) {
    const { json: d } = await this.#send('GET', `/repos/${owner}/${repo}/pulls/${number}`, { auth: await this.#authHeader(owner, repo, installationId) });
    return {
      number: d.number, title: d.title || '', author: d.user?.login || null, baseRef: d.base?.ref, headRef: d.head?.ref,
      headSha: d.head?.sha, htmlUrl: d.html_url, state: d.merged ? 'merged' : d.state, changedFiles: d.changed_files ?? 0,
      draft: Boolean(d.draft), isPrivate: Boolean(d.base?.repo?.private),
    };
  }

  // GitHub omits "patch" for binary files and for very large diffs, and lists at most 3000 files.
  async listFiles(owner, repo, number, { maxFiles = 100, expectedTotal, installationId } = {}) {
    const auth = await this.#authHeader(owner, repo, installationId);
    const files = [];
    for (let page = 1; page <= 30 && files.length < maxFiles; page += 1) {
      const { json } = await this.#send('GET', `/repos/${owner}/${repo}/pulls/${number}/files?per_page=100&page=${page}`, { auth });
      files.push(...json.map((f) => ({ filename: f.filename, status: f.status, additions: f.additions, deletions: f.deletions, patch: f.patch || null })));
      if (json.length < 100) break;
    }
    return { files: files.slice(0, maxFiles), totalChangedFiles: Math.max(expectedTotal ?? 0, files.length) };
  }

  async getFileContent(owner, repo, path, ref, { maxBytes = 200000, installationId } = {}) {
    try {
      const { res } = await this.#send('GET', `/repos/${owner}/${repo}/contents/${encodePath(path)}?ref=${encodeURIComponent(ref)}`,
        { auth: await this.#authHeader(owner, repo, installationId), accept: 'application/vnd.github.raw+json', raw: true });
      if ((res.headers.get('content-type') || '').includes('application/json')) return null; // a directory listing, not a file
      const declared = Number(res.headers.get('content-length'));
      if (Number.isFinite(declared) && declared > maxBytes) return null;
      const text = await res.text();
      return text.length > maxBytes ? null : text;
    } catch (err) {
      if (err.status === 404) return null;
      throw err;
    }
  }

  async createReview(owner, repo, number, { commitId, body, comments, installationId }) {
    const { json } = await this.#send('POST', `/repos/${owner}/${repo}/pulls/${number}/reviews`,
      { auth: await this.#authHeader(owner, repo, installationId), body: { commit_id: commitId, body, event: 'COMMENT', comments } });
    return { id: json.id };
  }

  async createIssueComment(owner, repo, number, body, { installationId } = {}) {
    const { json } = await this.#send('POST', `/repos/${owner}/${repo}/issues/${number}/comments`,
      { auth: await this.#authHeader(owner, repo, installationId), body: { body } });
    return { id: json.id };
  }

  // The repositories one installation was granted (what the repository picker shows).
  async listInstallationRepositories(installationId) {
    const auth = await this.#authHeader(null, null, installationId);
    const out = [];
    for (let page = 1; page <= 5; page += 1) {
      const { json } = await this.#send('GET', `/installation/repositories?per_page=100&page=${page}`, { auth });
      for (const r of json.repositories || []) {
        out.push({ owner: r.owner?.login, name: r.name, fullName: r.full_name, private: Boolean(r.private), defaultBranch: r.default_branch || null, archived: Boolean(r.archived) });
      }
      if ((json.repositories || []).length < 100) break;
    }
    return out;
  }

  // Open pull requests of one repository, read with the installation's own token.
  async listOpenPullRequests(owner, repo, { installationId } = {}) {
    const { json } = await this.#send('GET', `/repos/${owner}/${repo}/pulls?state=open&per_page=30&sort=updated&direction=desc`, { auth: await this.#authHeader(owner, repo, installationId) });
    return json.map((d) => ({ number: d.number, title: d.title || '', author: d.user?.login || null, draft: Boolean(d.draft), headSha: d.head?.sha, updatedAt: d.updated_at, url: d.html_url }));
  }

  // For the dashboard's "integration status" card. Never returns the token.
  async status() {
    if (!this.configured) return { configured: false, method: null, message: 'No GitHub credentials configured. Demo mode still works.' };
    if (this.authMode === 'github') return { configured: true, method: 'app', message: 'Multi-user mode: each user is served through their own GitHub App installations.' };
    if (this.method === 'app') return { configured: true, method: 'app', message: 'GitHub App credentials are configured.' };
    try {
      const { res, json } = await this.#send('GET', '/rate_limit', { auth: `Bearer ${this.config.token}` });
      const core = json.resources?.core || {};
      return { configured: true, method: 'token', reachable: true, rateLimit: { limit: core.limit, remaining: core.remaining, resetAt: core.reset ? new Date(core.reset * 1000).toISOString() : null }, status: res.status };
    } catch (err) {
      return { configured: true, method: 'token', reachable: false, error: { code: err.code || 'github_error', message: err.message } };
    }
  }
}
