// Shared test helpers. Tests never call the real GitHub or Gemini APIs.
import { createApp } from '../src/app.js';
import { loadConfig } from '../src/config/env.js';
import { createContainer } from '../src/container.js';
import { runMigrations } from '../src/database/migrate.js';
import { createDatabase } from '../src/database/pool.js';
import { demoFixtures } from '../src/demo/index.js';
import { FixtureSource } from '../src/demo/fixtureSource.js';
import { ScriptedProvider } from '../src/integrations/scriptedProvider.js';
import { ingest } from '../src/services/ingest.js';
import { createLogger } from '../src/utils/logger.js';
import { AppError } from '../src/utils/errors.js';

// By default tests use an in-memory Postgres (pg-mem). Set TEST_DATABASE_URL to use a real one.
const REAL_DB = process.env.TEST_DATABASE_URL || '';

export function testConfig(env = {}) {
  return loadConfig({
    NODE_ENV: 'test', DB_MODE: REAL_DB ? 'postgres' : 'memory', DATABASE_URL: REAL_DB, API_TOKEN: '', LOG_LEVEL: 'error',
    RATE_LIMIT_PER_MIN: '10000', ...env,
  });
}

export const fixture = (id) => demoFixtures.get(id);

// A fake GitHub built from a demo fixture.
export class FakeGitHub {
  constructor(fx = fixture('user-search-api'), { headSha } = {}) {
    this.source = new FixtureSource(fx);
    this.headSha = headSha || fx.pr.headSha;
    this.reviews = [];
    this.issueComments = [];
    this.failWith = null;
    this.reviewFailure = null;
    this.configured = true;
    this.method = 'token';
  }

  // Multi-user tests: `access` maps an installation id to the repositories ("owner/name") that installation was granted.
  async getPullRequest(owner, repo, number, opts = {}) {
    if (this.failWith) throw this.failWith;
    this.calls = this.calls || [];
    this.calls.push({ method: 'getPullRequest', installationId: opts.installationId, repo: `${owner}/${repo}` });
    if (this.access && opts.installationId && !this.access.get(Number(opts.installationId))?.has(`${owner}/${repo}`)) {
      throw new AppError(404, 'not_found', 'Repository, pull request or file not found on GitHub (or the token cannot see it)');
    }
    return { ...(await this.source.getPullRequest()), headSha: this.headSha, number };
  }
  async listInstallationRepositories(installationId) {
    return [...(this.access?.get(Number(installationId)) || [])].map((full) => { const [o, n] = full.split('/'); return { owner: o, name: n, fullName: full, private: false, defaultBranch: 'main', archived: false }; });
  }
  async listOpenPullRequests(owner, repo, { installationId } = {}) {
    if (!this.access?.get(Number(installationId))?.has(`${owner}/${repo}`)) throw new AppError(404, 'not_found', 'Repository not found');
    return [{ number: 101, title: 'Add user search and profile endpoints', author: 'dev', draft: false, headSha: this.headSha, updatedAt: '2026-01-01T00:00:00Z', url: null }];
  }
  listFiles(...args) { return this.source.listFiles(...args); }
  getFileContent(...args) { return this.source.getFileContent(...args); }
  async createReview(owner, repo, number, payload) {
    if (this.reviewFailure) { const f = this.reviewFailure; this.reviewFailure = null; throw f; }
    this.reviews.push({ owner, repo, number, payload });
    return { id: 9001 };
  }
  async createIssueComment(owner, repo, number, body) { this.issueComments.push({ owner, repo, number, body }); return { id: 9002 }; }
  async status() { return { configured: true, method: 'token' }; }
}

export async function createTestEnv({ env = {}, github, script, createProvider, eslintRunner, fetchImpl } = {}) {
  const config = testConfig(env);
  const logs = [];
  const logger = createLogger({ level: 'debug', secrets: config.secrets, write: (line) => logs.push(line) });
  const db = await createDatabase(config, logger);
  if (config.db.mode === 'postgres') {
    await db.query('DROP SCHEMA public CASCADE');
    await db.query('CREATE SCHEMA public');
  }
  await runMigrations(db, undefined, logger);
  const provider = createProvider || (script ? () => new ScriptedProvider(script) : () => null);
  const container = createContainer({ config, db, logger, github: github || new FakeGitHub(), createProvider: provider, eslintRunner, fetchImpl });
  return { config, db, logger, logs, container, store: container.store, close: async () => { await container.analysisService.idle(); await db.close(); } };
}

export async function startServer(container) {
  const app = createApp(container);
  const server = await new Promise((resolve) => { const s = app.listen(0, '127.0.0.1', () => resolve(s)); });
  const base = `http://127.0.0.1:${server.address().port}`;
  return { base, close: () => new Promise((resolve) => server.close(resolve)) };
}

export function api(base, token) {
  return async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, {
      method,
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...headers },
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let json;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json, text, headers: res.headers };
  };
}

// Build the PrContext the agent works with, from a fixture.
export async function contextFor(fx, configOverrides = {}) {
  const config = testConfig(configOverrides);
  return { config, context: await ingest(new FixtureSource(fx), { owner: fx.repo.owner, repo: fx.repo.name, number: fx.pr.number }, config) };
}

// ---- multi-user mode: a pretend GitHub for sign-in ----
export const GH_ENV = {
  AUTH_MODE: 'github', GITHUB_CLIENT_ID: 'Iv23test', GITHUB_CLIENT_SECRET: 'client-secret-value-123', GITHUB_APP_ID: '1', GITHUB_APP_PRIVATE_KEY: 'test-private-key',
  GITHUB_APP_SLUG: 'pr-risk-test', SESSION_SECRET: 's'.repeat(40), BASE_URL: 'http://localhost:5173', CORS_ORIGINS: 'http://localhost:5173', GITHUB_WEBHOOK_SECRET: 'whsec_test_secret_value',
};
export const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// A pretend GitHub for sign-in. The "code" in the URL says which person is signing in.
export class FakeOAuth {
  constructor(people) { this.people = people; this.installationsStatus = null; }
  fetch = async (url, init = {}) => {
    const u = String(url);
    if (u.endsWith('/login/oauth/access_token')) {
      const { code } = JSON.parse(init.body);
      return this.people[code] ? json({ access_token: `ghu_fake_token_${code}` }) : json({ error: 'bad_verification_code' }, 400);
    }
    const who = String(init.headers?.Authorization || '').replace('Bearer ghu_fake_token_', '');
    const person = this.people[who];
    if (!person) return json({ message: 'Bad credentials' }, 401);
    if (u.endsWith('/user')) return json(person.profile);
    if (u.includes('/user/installations')) return this.installationsStatus ? json({ message: 'You must authenticate with an access token authorized to a GitHub App' }, this.installationsStatus) : json({ installations: person.installations });
    return json({}, 404);
  };
}
export const PEOPLE = () => ({
  alice: { profile: { id: 1, login: 'alice', name: 'Alice', avatar_url: 'https://avatars.githubusercontent.com/u/1' }, installations: [{ id: 101, account: { login: 'alice', type: 'User' }, repository_selection: 'selected' }] },
  bob: { profile: { id: 2, login: 'bob', name: 'Bob', avatar_url: 'https://avatars.githubusercontent.com/u/2' }, installations: [{ id: 202, account: { login: 'bob-org', type: 'Organization' }, repository_selection: 'all' }] },
});
export const ACCESS = () => new Map([[101, new Set(['alice/shop-api'])], [202, new Set(['bob-org/web-app'])]]);

