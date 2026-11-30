import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../src/config/env.js';
import { GitHubClient } from '../src/integrations/github.js';
import { createLogger } from '../src/utils/logger.js';
import { signValue } from '../src/utils/cookies.js';
import { safeNextPath } from '../src/utils/cookies.js';
import { ACCESS, FakeGitHub, FakeOAuth, GH_ENV, PEOPLE, createTestEnv, json, startServer, testConfig } from './helpers.js';

async function setup({ env, people = PEOPLE() } = {}) {
  const github = new FakeGitHub();
  github.access = ACCESS();
  const oauth = new FakeOAuth(people);
  const t = await createTestEnv({ env: { ...GH_ENV, ...env }, github, fetchImpl: oauth.fetch });
  const server = await startServer(t.container);
  return { t, server, github, oauth, base: server.base, close: async () => { await server.close(); await t.close(); } };
}
const setCookies = (res) => res.headers.getSetCookie();
const cookieValue = (res, name) => { const c = setCookies(res).find((x) => x.startsWith(`${name}=`)); return c ? decodeURIComponent(c.split(';')[0].slice(name.length + 1)) : null; };

async function signIn(base, code) {
  const login = await fetch(`${base}/api/auth/github/login`, { redirect: 'manual' });
  const state = new URL(login.headers.get('location')).searchParams.get('state');
  const cb = await fetch(`${base}/api/auth/github/callback?code=${code}&state=${state}`, { redirect: 'manual', headers: { cookie: `prr_oauth=${encodeURIComponent(cookieValue(login, 'prr_oauth'))}` } });
  const sid = cookieValue(cb, 'prr_sid');
  const session = sid ? (await (await fetch(`${base}/api/auth/session`, { headers: { cookie: `prr_sid=${sid}` } })).json()).data : null;
  const call = async (method, path, body, headers = {}) => {
    const res = await fetch(base + path, { method, redirect: 'manual', headers: { 'Content-Type': 'application/json', ...(sid ? { cookie: `prr_sid=${sid}`, 'X-CSRF-Token': session.csrfToken } : {}), ...headers }, body: body === undefined ? undefined : JSON.stringify(body) });
    const text = await res.text();
    let j; try { j = JSON.parse(text); } catch { /* not JSON */ }
    return { status: res.status, json: j, headers: res.headers };
  };
  return { sid, csrf: session?.csrfToken, user: session?.user, callback: cb, login, call };
}
const LIVE = { owner: 'alice', repo: 'shop-api', number: 101, installationId: 101, useAi: false };

// ----------------------------------------------------------------------------- configuration
test('multi-user mode refuses to start with missing or weak settings', () => {
  const base = { NODE_ENV: 'development', DB_MODE: 'memory' };
  assert.throws(() => loadConfig({ ...base, AUTH_MODE: 'github' }), (e) => e instanceof ConfigError && ['GITHUB_CLIENT_ID', 'GITHUB_CLIENT_SECRET', 'GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'SESSION_SECRET'].every((n) => e.message.includes(n)));
  assert.throws(() => loadConfig({ ...base, ...GH_ENV, SESSION_SECRET: 'short' }), /SESSION_SECRET/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', API_TOKEN: 'a'.repeat(20), ...GH_ENV }), /https/);
  assert.doesNotThrow(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', API_TOKEN: 'a'.repeat(20), ...GH_ENV, BASE_URL: 'https://app.example.com' }));
  assert.equal(loadConfig({ ...base }).auth.mode, 'none');
});

// ----------------------------------------------------------------------------- sign in
test('the sign-in redirect carries a random state, and never redirects off-site', async () => {
  const s = await setup();
  const login = await fetch(`${s.base}/api/auth/github/login?next=//evil.example`, { redirect: 'manual' });
  assert.equal(login.status, 302);
  const loc = new URL(login.headers.get('location'));
  assert.equal(`${loc.origin}${loc.pathname}`, 'https://github.com/login/oauth/authorize');
  assert.equal(loc.searchParams.get('client_id'), 'Iv23test');
  assert.equal(loc.searchParams.get('redirect_uri'), 'http://localhost:5173/api/auth/github/callback');
  assert.ok(loc.searchParams.get('state').length >= 30);
  const cookie = setCookies(login).find((c) => c.startsWith('prr_oauth='));
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/);
  for (const bad of ['//evil.example', 'https://evil.example', '/\\evil', 'javascript:alert(1)', '/api/analyses', 'x'.repeat(300)]) assert.equal(safeNextPath(bad), '/', bad);
  assert.equal(safeNextPath('/repositories?tab=1'), '/repositories?tab=1');
  await s.close();
});

test('the callback rejects a missing, wrong, expired or forged state, and a cancelled sign-in', async () => {
  const s = await setup();
  const start = await fetch(`${s.base}/api/auth/github/login`, { redirect: 'manual' });
  const state = new URL(start.headers.get('location')).searchParams.get('state');
  const cookie = `prr_oauth=${encodeURIComponent(cookieValue(start, 'prr_oauth'))}`;
  const attempt = (query, headers = {}) => fetch(`${s.base}/api/auth/github/callback?${query}`, { redirect: 'manual', headers });
  const expectFail = async (res, code) => { assert.equal(res.status, 302); assert.equal(res.headers.get('location'), `/login?error=${code}`); assert.equal(cookieValue(res, 'prr_sid'), null); };
  await expectFail(await attempt(`code=alice&state=${state}`), 'invalid_state');                                   // no cookie at all
  await expectFail(await attempt('code=alice&state=wrong', { cookie }), 'invalid_state');                        // wrong state
  await expectFail(await attempt('code=alice', { cookie }), 'invalid_state');                                    // missing state
  const forged = signValue('another-secret-another-secret-12345', { state: 'x', next: '/', exp: Date.now() + 60000 });
  await expectFail(await attempt('code=alice&state=x', { cookie: `prr_oauth=${encodeURIComponent(forged)}` }), 'invalid_state'); // wrong signing key
  const expired = signValue(GH_ENV.SESSION_SECRET, { state: 'x', next: '/', exp: Date.now() - 1000 });
  await expectFail(await attempt('code=alice&state=x', { cookie: `prr_oauth=${encodeURIComponent(expired)}` }), 'invalid_state');
  await expectFail(await attempt('error=access_denied', { cookie }), 'access_denied');
  await expectFail(await attempt(`code=unknown&state=${state}`, { cookie }), 'oauth_failed');                    // GitHub rejects the code
  await s.close();
});

test('first sign-in creates the user (sign-up), later sign-ins reuse it, and the session cookie is locked down', async () => {
  const s = await setup();
  const a1 = await signIn(s.base, 'alice');
  assert.equal(a1.callback.status, 302);
  assert.equal(a1.callback.headers.get('location'), '/');
  const cookie = setCookies(a1.callback).find((c) => c.startsWith('prr_sid='));
  assert.match(cookie, /HttpOnly/); assert.match(cookie, /SameSite=Lax/); assert.match(cookie, /Max-Age=\d+/); assert.doesNotMatch(cookie, /Secure/);
  assert.deepEqual([a1.user.login, a1.user.name], ['alice', 'Alice']);
  const a2 = await signIn(s.base, 'alice');
  assert.equal(a2.user.id, a1.user.id, 'the same GitHub account is the same user');
  assert.equal((await s.t.db.query('SELECT COUNT(*) AS c FROM users')).rows[0].c.toString(), '1');
  assert.equal((await s.t.db.query('SELECT COUNT(*) AS c FROM sessions')).rows[0].c.toString(), '2');
  await s.close();

  const secure = await setup({ env: { BASE_URL: 'https://app.example.com', CORS_ORIGINS: 'https://app.example.com' } });
  const login = await signIn(secure.base, 'alice');
  assert.match(setCookies(login.callback).find((c) => c.startsWith('prr_sid=')), /Secure/);
  await secure.close();
});

test('only a hash of the session token is stored, and the GitHub token is never stored', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const everything = JSON.stringify([(await s.t.db.query('SELECT * FROM sessions')).rows, (await s.t.db.query('SELECT * FROM users')).rows, (await s.t.db.query('SELECT * FROM user_installations')).rows]);
  assert.ok(!everything.includes(a.sid), 'the raw session token must not be in the database');
  assert.ok(!everything.includes('ghu_fake_token'), 'the GitHub token must not be in the database');
  assert.ok(!s.t.logs.join('\n').includes('ghu_fake_token') && !s.t.logs.join('\n').includes(a.sid), 'no secret in the logs');
  assert.equal((await s.t.db.query('SELECT id_hash FROM sessions')).rows[0].id_hash.length, 64);
  await s.close();
});

test('installations come from GitHub on every sign-in; revoked access disappears', async () => {
  const people = PEOPLE();
  const s = await setup({ people });
  const first = await signIn(s.base, 'alice');
  assert.deepEqual((await s.t.store.listUserInstallations(first.user.id)).map((i) => i.id), [101]);
  people.alice.installations = [{ id: 303, account: { login: 'new-org', type: 'Organization' }, repository_selection: 'all' }];
  await signIn(s.base, 'alice');
  assert.deepEqual((await s.t.store.listUserInstallations(first.user.id)).map((i) => i.id), [303]);
  await s.close();
});

test('if GitHub refuses to list installations (403), sign-in still works with zero installations and a visible notice', async () => {
  const s = await setup();
  s.oauth.installationsStatus = 403;
  const a = await signIn(s.base, 'alice');
  assert.ok(a.sid, 'the person is signed in, not stuck on the login page');
  assert.equal(a.callback.headers.get('location'), '/?notice=installations_unavailable');
  const repos = await a.call('GET', '/api/repositories');
  assert.deepEqual(repos.json.data.installations, []);
  assert.equal((await a.call('POST', '/api/analyses', LIVE)).status, 403, 'with no installations nothing can be analyzed');
  await s.close();
});

// ----------------------------------------------------------------------------- sessions and CSRF
test('every API route needs a valid session; bad, unknown and expired cookies are refused', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  for (const path of ['/api/analyses', '/api/stats', '/api/repositories', '/api/me', '/api/settings']) {
    assert.equal((await fetch(s.base + path)).status, 401, path);
    assert.equal((await fetch(s.base + path, { headers: { cookie: 'prr_sid=garbage-garbage-garbage-garbage' } })).status, 401, `${path} with a bad cookie`);
    assert.equal((await a.call('GET', path)).status === 401, false, `${path} works when signed in`);
  }
  assert.equal((await fetch(`${s.base}/api/health`)).status, 200, 'health stays public');
  const session = await (await fetch(`${s.base}/api/auth/session`)).json();
  assert.deepEqual([session.data.authenticated, session.data.user, session.data.mode], [false, null, 'github']);
  await s.t.db.query("UPDATE sessions SET expires_at = now() - interval '1 minute'");
  assert.equal((await a.call('GET', '/api/analyses')).status, 401, 'an expired session is refused');
  assert.equal((await s.t.db.query('SELECT COUNT(*) AS c FROM sessions')).rows[0].c.toString(), '0', 'and cleaned up');
  await s.close();
});

test('state-changing requests need the CSRF token and an allowed origin', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const withCookie = { cookie: `prr_sid=${a.sid}`, 'Content-Type': 'application/json' };
  const post = (headers) => fetch(`${s.base}/api/demo/analyses`, { method: 'POST', headers: { ...withCookie, ...headers }, body: JSON.stringify({ fixtureId: 'user-search-api' }) });
  assert.equal((await post({})).status, 403, 'no CSRF token');
  assert.equal((await post({ 'X-CSRF-Token': 'wrong' })).status, 403, 'wrong CSRF token');
  assert.equal((await post({ 'X-CSRF-Token': a.csrf, Origin: 'https://evil.example' })).status, 403, 'foreign origin');
  assert.equal((await post({ 'X-CSRF-Token': a.csrf, Origin: 'http://localhost:5173' })).status, 202, 'correct token and origin');
  assert.equal((await post({ 'X-CSRF-Token': a.csrf })).status, 202, 'correct token, no Origin header');
  const patch = await fetch(`${s.base}/api/findings/00000000-0000-4000-8000-000000000000`, { method: 'PATCH', headers: withCookie, body: JSON.stringify({ reviewStatus: 'approved' }) });
  assert.equal(patch.status, 403, 'PATCH needs the token as well');
  await s.t.container.analysisService.idle();
  await s.close();
});

test('logout ends the session; logout-all ends every session of that user only', async () => {
  const s = await setup();
  const a1 = await signIn(s.base, 'alice');
  const a2 = await signIn(s.base, 'alice');
  const b = await signIn(s.base, 'bob');
  assert.equal((await fetch(`${s.base}/api/auth/logout`, { method: 'POST', headers: { cookie: `prr_sid=${a1.sid}` } })).status, 403, 'logout needs the CSRF token too');
  const out = await a1.call('POST', '/api/auth/logout');
  assert.equal(out.status, 200);
  assert.match(out.headers.getSetCookie().find((c) => c.startsWith('prr_sid=')), /Max-Age=0/);
  assert.equal((await a1.call('GET', '/api/analyses')).status, 401, 'the old cookie no longer works');
  assert.equal((await a2.call('GET', '/api/analyses')).status, 200, 'other sessions are untouched');
  const all = await a2.call('POST', '/api/auth/logout-all');
  assert.equal(all.json.data.sessionsClosed, 1);
  assert.equal((await a2.call('GET', '/api/analyses')).status, 401);
  assert.equal((await b.call('GET', '/api/analyses')).status, 200, "another user's session is untouched");
  await s.close();
});

test('profile shows the user, their installations and session', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const me = (await a.call('GET', '/api/me')).json.data;
  assert.equal(me.user.login, 'alice');
  assert.deepEqual(me.installations.map((i) => [i.id, i.account, i.accountType]), [[101, 'alice', 'User']]);
  assert.equal(me.session.activeSessions, 1);
  assert.equal(me.app.installUrl, 'https://github.com/apps/pr-risk-test/installations/new');
  assert.equal((await fetch(`${s.base}/api/auth/github/setup`, { redirect: 'manual' })).headers.get('location'), '/api/auth/github/login?next=/repositories');
  await s.close();
});

// ----------------------------------------------------------------------------- repository selection and analysis
test('repository selection lists only the repositories of the user\'s own installations', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const b = await signIn(s.base, 'bob');
  const ra = (await a.call('GET', '/api/repositories')).json.data;
  assert.deepEqual(ra.installations.map((i) => [i.id, i.repositories.map((r) => r.fullName)]), [[101, ['alice/shop-api']]]);
  const rb = (await b.call('GET', '/api/repositories')).json.data;
  assert.deepEqual(rb.installations.map((i) => [i.id, i.repositories.map((r) => r.fullName)]), [[202, ['bob-org/web-app']]]);
  assert.equal(JSON.stringify(ra).includes('web-app'), false);
  const pulls = await a.call('GET', '/api/repositories/alice/shop-api/pulls?installationId=101');
  assert.equal(pulls.json.data[0].number, 101);
  assert.equal((await a.call('GET', '/api/repositories/bob-org/web-app/pulls?installationId=202')).status, 403, "someone else's installation");
  assert.equal((await a.call('GET', '/api/repositories/bob-org/web-app/pulls?installationId=101')).status, 404, "a repository outside the installation");
  assert.equal((await a.call('GET', '/api/repositories/../x/pulls?installationId=101')).status === 200, false);
  await s.close();
});

test('analyses can only be started on repositories the user is authorized for, and are tied to their installation', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  assert.equal((await a.call('POST', '/api/analyses', { ...LIVE, installationId: undefined })).status, 400, 'an installation is required');
  assert.equal((await a.call('POST', '/api/analyses', { ...LIVE, installationId: 202 })).status, 403, "bob's installation");
  assert.equal((await a.call('POST', '/api/analyses', { ...LIVE, installationId: 999 })).status, 403, 'unknown installation');
  const outside = await a.call('POST', '/api/analyses', { ...LIVE, owner: 'bob-org', repo: 'web-app' });
  assert.equal(outside.status, 404, "a repository the installation cannot see looks like it doesn't exist");
  const ok = await a.call('POST', '/api/analyses', LIVE);
  assert.equal(ok.status, 202);
  await s.t.container.analysisService.idle();
  const row = await s.t.store.getAnalysis(ok.json.data.analysisId);
  assert.deepEqual([String(row.userId), Number(row.installationId)], [a.user.id, 101]);
  assert.ok(s.github.calls.every((c) => c.installationId === undefined || c.installationId === 101), 'GitHub was only ever called as alice\'s installation');
  assert.ok(!s.github.calls.some((c) => c.installationId === undefined), 'no GitHub call was made without an installation');
  await s.close();
});

// ----------------------------------------------------------------------------- isolation between users
test('users never see each other\'s analyses, findings, history, stats or reports', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const b = await signIn(s.base, 'bob');
  const mine = await a.call('POST', '/api/analyses', LIVE);
  const demo = await a.call('POST', '/api/demo/analyses', { fixtureId: 'user-search-api' });
  await s.t.container.analysisService.idle();
  const id = mine.json.data.analysisId;
  const findings = (await a.call('GET', `/api/analyses/${id}/findings`)).json.data;
  assert.ok(findings.length >= 3);
  const fid = findings[0].id;

  for (const path of [`/api/analyses/${id}`, `/api/analyses/${id}/steps`, `/api/analyses/${id}/findings`, `/api/analyses/${id}/report?format=markdown`, `/api/analyses/${id}/report?format=json`, `/api/findings/${fid}`,
    `/api/analyses/${demo.json.data.analysisId}`]) {
    assert.equal((await b.call('GET', path)).status, 404, `bob must not read ${path}`);
    assert.equal((await a.call('GET', path)).status, 200, `alice can read ${path}`);
  }
  assert.equal((await b.call('PATCH', `/api/findings/${fid}`, { reviewStatus: 'approved' })).status, 404, 'bob cannot approve alice\'s finding');
  assert.equal((await b.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 404, 'bob cannot publish alice\'s analysis');
  assert.equal((await b.call('POST', `/api/analyses/${id}/publish`, { dryRun: true })).status, 404);
  assert.equal((await a.call('GET', `/api/findings/${fid}`)).json.data.reviewStatus, 'pending', 'and nothing changed');

  assert.equal((await b.call('GET', '/api/analyses')).json.meta.total, 0, "bob's history is empty");
  assert.equal((await a.call('GET', '/api/analyses')).json.meta.total, 2);
  assert.equal((await b.call('GET', '/api/stats')).json.data.analyses, 0);
  assert.equal((await a.call('GET', '/api/stats')).json.data.analyses, 2);
  const inbox = async (who) => { const list = (await who.call('GET', '/api/analyses?pageSize=30')).json.data; let n = 0; for (const x of list) n += (await who.call('GET', `/api/analyses/${x.id}/findings`)).json.data.length; return n; };
  assert.equal(await inbox(b), 0, "bob's findings inbox is empty");
  assert.ok(await inbox(a) >= 3);
  await s.close();
});

test('two users can analyze the same pull request without seeing each other, or colliding', async () => {
  const github = new FakeGitHub();
  github.access = new Map([[101, new Set(['shared/repo'])], [202, new Set(['shared/repo'])]]);
  const oauth = new FakeOAuth(PEOPLE());
  const t = await createTestEnv({ env: GH_ENV, github, fetchImpl: oauth.fetch });
  const server = await startServer(t.container);
  const a = await signIn(server.base, 'alice');
  const b = await signIn(server.base, 'bob');
  const body = { owner: 'shared', repo: 'repo', number: 5, useAi: false };
  const ra = await a.call('POST', '/api/analyses', { ...body, installationId: 101 });
  const rb = await b.call('POST', '/api/analyses', { ...body, installationId: 202 });
  assert.deepEqual([ra.status, rb.status], [202, 202], 'no "already running" answer that would reveal the other user');
  assert.notEqual(ra.json.data.analysisId, rb.json.data.analysisId);
  assert.equal((await a.call('POST', '/api/analyses', { ...body, installationId: 101 })).status, 409, 'but a user is still told about their own duplicate');
  await t.container.analysisService.idle();
  assert.equal((await b.call('GET', `/api/analyses/${ra.json.data.analysisId}`)).status, 404);
  await server.close(); await t.close();
});

// ----------------------------------------------------------------------------- publishing
test('publishing: owner only, through their installation, re-checked, and recorded', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const id = (await a.call('POST', '/api/analyses', LIVE)).json.data.analysisId;
  await s.t.container.analysisService.idle();
  const [f1] = (await a.call('GET', `/api/analyses/${id}/findings`)).json.data;
  assert.equal((await a.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 400, 'nothing approved yet');
  await a.call('PATCH', `/api/findings/${f1.id}`, { reviewStatus: 'approved' });
  assert.equal((await a.call('POST', `/api/analyses/${id}/publish`, {})).status, 400, 'confirmation is required');

  await s.t.db.query("UPDATE user_installations SET verified_at = now() - interval '3 days'");
  const stale = await a.call('POST', `/api/analyses/${id}/publish`, { confirm: true });
  assert.deepEqual([stale.status, stale.json.error.code], [403, 'reauth_required']);
  assert.equal(s.github.reviews.length, 0);
  assert.equal((await a.call('POST', `/api/analyses/${id}/publish`, { dryRun: true })).status, 200, 'previews are always allowed');

  const again = await signIn(s.base, 'alice'); // signing in re-verifies access with GitHub
  const done = await again.call('POST', `/api/analyses/${id}/publish`, { confirm: true });
  assert.deepEqual([done.status, done.json.data.published], [200, 1]);
  assert.equal(s.github.reviews[0].payload.installationId, 101, 'posted as alice\'s installation, never a personal token');
  assert.equal((await s.t.db.query('SELECT published_by FROM published_reviews')).rows[0].published_by, 'alice');

  await s.t.db.query('DELETE FROM user_installations WHERE user_id = $1', [a.user.id]);
  await again.call('PATCH', `/api/findings/${(await again.call('GET', `/api/analyses/${id}/findings`)).json.data[1].id}`, { reviewStatus: 'approved' });
  assert.equal((await again.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 403, 'access removed on GitHub: publishing is refused');
  await s.close();
});

test('demo analyses are owned by the user who ran them and still cannot be published', async () => {
  const s = await setup();
  const a = await signIn(s.base, 'alice');
  const id = (await a.call('POST', '/api/demo/analyses', { fixtureId: 'user-search-api' })).json.data.analysisId;
  await s.t.container.analysisService.idle();
  const [f] = (await a.call('GET', `/api/analyses/${id}/findings`)).json.data;
  await a.call('PATCH', `/api/findings/${f.id}`, { reviewStatus: 'approved' });
  assert.equal((await a.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 400);
  assert.equal((await a.call('GET', '/api/analyses?mode=demo')).json.meta.total, 1);
  await s.close();
});

// ----------------------------------------------------------------------------- GitHub client and webhooks
test('in multi-user mode the GitHub client never falls back to a personal token', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url: String(url), auth: init.headers.Authorization });
    if (String(url).includes('/access_tokens')) return json({ token: 'ghs_installation_token', expires_at: new Date(Date.now() + 3600_000).toISOString() }, 201);
    return json({ number: 1, title: 't', head: { sha: 'abc' }, base: { ref: 'main', repo: { private: false } }, changed_files: 1 });
  };
  const config = testConfig({ ...GH_ENV, GITHUB_APP_PRIVATE_KEY: pem.replace(/\n/g, '\\n'), GITHUB_TOKEN: 'ghp_personal_token_that_must_not_be_used' });
  const client = new GitHubClient({ config, fetchImpl, logger: createLogger({ level: 'silent' }) });
  await assert.rejects(client.getPullRequest('o', 'r', 1), (e) => e.code === 'github_installation_required');
  assert.equal(calls.length, 0, 'no request was made');
  await client.getPullRequest('o', 'r', 1, { installationId: 101 });
  assert.match(calls[0].url, /\/app\/installations\/101\/access_tokens$/);
  assert.equal(calls[1].auth, 'Bearer ghs_installation_token');
  assert.ok(!calls.some((c) => String(c.auth).includes('ghp_personal')));
});

test('webhooks keep installations in sync, and never start analyses in multi-user mode', async () => {
  const s = await setup({ env: { AUTO_ANALYZE_ON_WEBHOOK: 'true' } });
  const a = await signIn(s.base, 'alice');
  const { signPayload } = await import('../src/integrations/webhookSignature.js');
  const hook = async (event, payload, delivery) => {
    const body = JSON.stringify(payload);
    const res = await fetch(`${s.base}/api/webhooks/github`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': signPayload(GH_ENV.GITHUB_WEBHOOK_SECRET, Buffer.from(body)) }, body });
    return { status: res.status, json: await res.json() };
  };
  assert.equal((await hook('installation', { action: 'suspend', installation: { id: 101 } }, 'd1')).json.data.status, 'recorded');
  assert.equal((await s.t.store.listUserInstallations(a.user.id))[0].suspendedAt !== null, true);
  assert.equal((await a.call('POST', '/api/analyses', LIVE)).status, 409, 'a suspended installation cannot be used');
  await hook('installation', { action: 'unsuspend', installation: { id: 101 } }, 'd2');
  await hook('installation', { action: 'deleted', installation: { id: 101 } }, 'd3');
  assert.deepEqual(await s.t.store.listUserInstallations(a.user.id), []);
  const pr = await hook('pull_request', { action: 'opened', repository: { name: 'shop-api', private: false, owner: { login: 'alice' } }, pull_request: { number: 1 } }, 'd4');
  assert.deepEqual([pr.status, pr.json.data.reason], [202, 'multi_user_mode']);
  assert.equal((await s.t.store.listAnalyses({ limit: 10, offset: 0 })).total, 0);
  await s.close();
});
