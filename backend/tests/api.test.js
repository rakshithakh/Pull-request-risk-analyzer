import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lineOf } from '../src/demo/fixtureSource.js';
import { LlmError } from '../src/integrations/llmErrors.js';
import { signPayload } from '../src/integrations/webhookSignature.js';
import { AppError, unavailable } from '../src/utils/errors.js';
import { FakeGitHub, api, createTestEnv, fixture, startServer } from './helpers.js';

const TOKEN = 'test-token-test-token-1234';
const BODY = { owner: 'demo-org', repo: 'shop-api', number: 101 };
const PATH = 'src/routes/users.js';
const idorLine = lineOf(fixture('user-search-api').contents.get(PATH), "'SELECT * FROM profiles");
const SCRIPT = {
  steps: [{ calls: [{ name: 'read_file_context', args: { path: PATH, startLine: idorLine - 1, endLine: idorLine + 1 } }] }, { calls: [] }],
  findings: [{ title: 'Missing ownership check', severity: 'high', confidence: 'high', category: 'authn_authz', path: PATH, line: idorLine, evidence: 'WHERE user_id = $1', explanation: 'e', impact: 'i', recommendation: 'r' }],
};

async function setup({ env, script = SCRIPT, github, createProvider } = {}) {
  const t = await createTestEnv({ env: { API_TOKEN: TOKEN, ...env }, script, github, createProvider });
  const server = await startServer(t.container);
  const call = api(server.base, TOKEN);
  return { t, server, call, gh: t.container.github, close: async () => { await server.close(); await t.close(); } };
}
async function analyze(s, body = BODY) {
  const res = await s.call('POST', '/api/analyses', body);
  await s.t.container.analysisService.idle();
  return res;
}
const idOf = (res) => res.json.data.analysisId;

test('health is public; everything else needs the API token; errors share one JSON shape', async () => {
  const s = await setup();
  const anon = api(s.server.base);
  assert.deepEqual([(await anon('GET', '/api/health')).status, (await anon('GET', '/api/health')).json.data.status], [200, 'ok']);
  for (const [method, path] of [['GET', '/api/analyses'], ['POST', '/api/analyses'], ['GET', '/api/settings'], ['PATCH', '/api/findings/x'], ['POST', '/api/demo/analyses']]) {
    const r = await anon(method, path, method === 'GET' ? undefined : {});
    assert.equal(r.status, 401, `${method} ${path}`);
    assert.equal(r.json.error.code, 'unauthorized');
    assert.ok(r.json.error.requestId);
  }
  assert.equal((await api(s.server.base, 'wrong-token')('GET', '/api/analyses')).status, 401);
  assert.equal((await s.call('GET', '/api/analyses')).status, 200);
  const missing = await s.call('GET', '/api/nope');
  assert.deepEqual([missing.status, missing.json.error.code], [404, 'not_found']);
  const badJson = await s.call('POST', '/api/analyses', '{not json');
  assert.deepEqual([badJson.status, badJson.json.error.code], [400, 'bad_request']);
  assert.equal((await s.call('POST', '/api/analyses', { owner: 'a'.repeat(200_000) })).status, 413);
  await s.close();
});

test('input validation returns 400 with the field name; nothing reaches GitHub', async () => {
  const s = await setup();
  for (const [body, field] of [[{ ...BODY, owner: '../etc' }, 'owner'], [{ ...BODY, repo: 'a/b' }, 'repo'], [{ ...BODY, number: 0 }, 'number'], [{ ...BODY, number: '12abc' }, 'number'], [{ ...BODY, useAi: 'yes' }, 'useAi'], [{}, 'owner']]) {
    const r = await s.call('POST', '/api/analyses', body);
    assert.equal(r.status, 400, JSON.stringify(body));
    assert.equal(r.json.error.details.field, field);
  }
  for (const path of ['/api/analyses/not-a-uuid', '/api/analyses/not-a-uuid/findings', '/api/findings/xyz']) assert.equal((await s.call('GET', path)).status, 400, path);
  assert.equal((await s.call('GET', '/api/analyses/00000000-0000-4000-8000-000000000000')).status, 404);
  for (const q of ['?page=0', '?pageSize=1000', '?mode=weird', '?status=nope', '?repo=../x']) assert.equal((await s.call('GET', `/api/analyses${q}`)).status, 400, q);
  await s.close();
});

test('a full analysis: start, status, results, steps, findings, reports', async () => {
  const s = await setup();
  const started = await s.call('POST', '/api/analyses', BODY);
  assert.equal(started.status, 202);
  assert.equal(started.json.data.status, 'queued');
  await s.t.container.analysisService.idle();
  const id = idOf(started);
  const a = (await s.call('GET', `/api/analyses/${id}`)).json.data;
  assert.equal(a.status, 'completed');
  assert.equal(a.repository.fullName, 'demo-org/shop-api');
  assert.equal(typeof a.risk.score, 'number');
  assert.ok(['low', 'moderate', 'high', 'critical'].includes(a.risk.category));
  assert.ok(a.risk.breakdown.reasons.length > 0 && a.risk.breakdown.topFiles[0].path === PATH);
  assert.equal(a.llm.used, true);
  assert.ok(a.counts.active >= 4);

  const steps = (await s.call('GET', `/api/analyses/${id}/steps`)).json.data;
  assert.ok(steps.toolExecutions.some((t) => t.origin === 'baseline' && t.tool === 'run_eslint'));
  assert.ok(steps.toolExecutions.some((t) => t.origin === 'model' && t.tool === 'read_file_context'));
  assert.ok(steps.steps.some((x) => x.name === 'synthesis'));

  const all = (await s.call('GET', `/api/analyses/${id}/findings`)).json.data;
  const f = all.find((x) => x.title === 'Missing ownership check');
  assert.deepEqual([f.verificationStatus, f.source, f.reviewStatus, f.lineStart], ['likely', 'llm', 'pending', idorLine]);
  assert.match(f.key, /^F-/);
  for (const [query, check] of [['severity=high', (x) => x.severity === 'high'], ['verification=confirmed', (x) => x.verificationStatus === 'confirmed'], ['q=eval', (x) => /eval/i.test(x.title)], ['review=approved', () => false]]) {
    const filtered = (await s.call('GET', `/api/analyses/${id}/findings?${query}`)).json.data;
    assert.ok(filtered.every(check), query);
  }
  assert.equal((await s.call('GET', `/api/analyses/${id}/findings?review=approved`)).json.data.length, 0);
  assert.equal((await s.call('GET', `/api/analyses/${id}/findings?severity=nope`)).status, 400);
  assert.ok(!JSON.stringify(all).includes('Sup3rS3cret'), 'secret values are masked everywhere');

  const md = (await s.call('GET', `/api/analyses/${id}/report?format=markdown`)).json.data.content;
  assert.match(md, /# PR Risk Report: demo-org\/shop-api#101/);
  assert.match(md, /heuristic, not a probability/);
  assert.match(md, /Missing ownership check/);
  const js = (await s.call('GET', `/api/analyses/${id}/report?format=json`)).json.data.content;
  assert.ok(js.analysis.id === id && js.findings.length === all.length && js.agent.toolExecutions.length > 0);
  assert.equal((await s.call('GET', `/api/analyses/${id}/report?format=pdf`)).status, 400);
  await s.close();
});

test('GitHub problems surface as specific HTTP errors', async () => {
  for (const [error, status, code] of [[new AppError(404, 'not_found', 'nf'), 404, 'not_found'], [new AppError(429, 'github_rate_limited', 'slow down', { retryAfterSeconds: 30 }), 429, 'github_rate_limited'],
    [new AppError(502, 'github_auth_failed', 'bad creds'), 502, 'github_auth_failed'], [unavailable('github_not_configured', 'no github'), 503, 'github_not_configured']]) {
    const gh = new FakeGitHub();
    gh.failWith = error;
    const s = await setup({ github: gh });
    const r = await s.call('POST', '/api/analyses', BODY);
    assert.deepEqual([r.status, r.json.error.code], [status, code]);
    if (code === 'github_rate_limited') assert.equal(r.json.error.details.retryAfterSeconds, 30);
    await s.close();
  }
});

test('the same commit cannot be analysed twice at once', async () => {
  const s = await setup();
  const first = await s.call('POST', '/api/analyses', BODY);
  const second = await s.call('POST', '/api/analyses', BODY);
  assert.equal(first.status, 202);
  assert.equal(second.status, 409);
  assert.equal(second.json.error.details.analysisId, idOf(first));
  await s.t.container.analysisService.idle();
  assert.equal((await s.call('POST', '/api/analyses', BODY)).status, 202, 'allowed again once the first run is finished');
  await s.close();
});

test('private repositories need explicit consent before code is sent to the AI', async () => {
  class PrivateGitHub extends FakeGitHub { async getPullRequest(...a) { return { ...(await super.getPullRequest(...a)), isPrivate: true }; } }
  const s = await setup({ github: new PrivateGitHub() });
  const refused = await s.call('POST', '/api/analyses', BODY);
  assert.equal(refused.status, 400);
  assert.equal(refused.json.error.details.field, 'confirmPrivateRepoAi');
  const toolsOnly = await analyze(s, { ...BODY, useAi: false });
  assert.equal(toolsOnly.status, 202);
  await s.t.container.analysisService.idle();
  const allowed = await analyze(s, { ...BODY, confirmPrivateRepoAi: true });
  assert.equal(allowed.status, 202);
  await s.close();
});

test('history is paginated and filterable', async () => {
  const s = await setup();
  for (const fixtureId of ['user-search-api', 'docs-injection-attempt', 'profile-card-refactor']) await s.call('POST', '/api/demo/analyses', { fixtureId });
  await s.t.container.analysisService.idle();
  await analyze(s);
  const p1 = await s.call('GET', '/api/analyses?page=1&pageSize=3');
  assert.deepEqual([p1.json.data.length, p1.json.meta.total, p1.json.meta.totalPages], [3, 4, 2]);
  const p2 = await s.call('GET', '/api/analyses?page=2&pageSize=3');
  assert.equal(p2.json.data.length, 1);
  assert.ok(new Set([...p1.json.data, ...p2.json.data].map((x) => x.id)).size === 4, 'no duplicates across pages');
  assert.ok(p1.json.data.every((a) => a.counts && typeof a.counts.active === 'number'), 'the list includes finding counts');
  assert.equal((await s.call('GET', '/api/analyses?mode=demo')).json.meta.total, 3);
  assert.equal((await s.call('GET', '/api/analyses?repo=demo-org/shop-api&mode=live')).json.meta.total, 1);
  assert.equal((await s.call('GET', '/api/analyses?status=failed')).json.meta.total, 0);
  const stats = (await s.call('GET', '/api/stats')).json.data;
  assert.equal(stats.analyses, 4);
  assert.equal(stats.demoAnalyses, 3);
  assert.ok(stats.findingsBySeverity.high >= 1);
  await s.close();
});

test('humans can dismiss and approve findings; the risk score follows their decisions', async () => {
  const s = await setup();
  const id = idOf(await analyze(s));
  const before = (await s.call('GET', `/api/analyses/${id}`)).json.data.risk.score;
  const findings = (await s.call('GET', `/api/analyses/${id}/findings`)).json.data;
  const target = findings.find((f) => f.severity === 'high');
  const dismissed = await s.call('PATCH', `/api/findings/${target.id}`, { reviewStatus: 'dismissed', note: 'test code', falsePositive: true });
  assert.equal(dismissed.status, 200);
  assert.deepEqual([dismissed.json.data.reviewStatus, dismissed.json.data.verificationStatus], ['dismissed', 'false_positive']);
  assert.equal(dismissed.json.data.decisions.length, 1);
  const after = (await s.call('GET', `/api/analyses/${id}`)).json.data;
  assert.ok(after.risk.score < before);
  assert.ok(after.risk.breakdown.reasons.some((r) => /dismissed/.test(r)));
  assert.equal((await s.call('PATCH', `/api/findings/${target.id}`, { reviewStatus: 'merged' })).status, 400);
  assert.equal((await s.call('PATCH', `/api/findings/${target.id}`, { reviewStatus: 'approved', falsePositive: true })).status, 400);
  assert.equal((await s.call('PATCH', '/api/findings/00000000-0000-4000-8000-000000000000', { reviewStatus: 'approved' })).status, 404);
  const detail = (await s.call('GET', `/api/findings/${target.id}`)).json.data;
  assert.equal(detail.reviewNote, 'test code');
  await s.close();
});

test('publishing is gated: approval, explicit confirmation, a fresh commit, never for demos', async () => {
  const s = await setup();
  const id = idOf(await analyze(s));
  const findings = (await s.call('GET', `/api/analyses/${id}/findings`)).json.data;
  const [one, two] = findings;
  assert.equal((await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 400, 'nothing approved yet');
  assert.equal((await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true, findingIds: [one.id] })).status, 400, 'pending findings cannot be published');

  await s.call('PATCH', `/api/findings/${one.id}`, { reviewStatus: 'approved' });
  await s.call('PATCH', `/api/findings/${two.id}`, { reviewStatus: 'approved' });
  const noConfirm = await s.call('POST', `/api/analyses/${id}/publish`, {});
  assert.equal(noConfirm.status, 400);
  assert.match(noConfirm.json.error.message, /confirm/);
  assert.equal(s.gh.reviews.length, 0);

  const preview = await s.call('POST', `/api/analyses/${id}/publish`, { dryRun: true });
  assert.deepEqual([preview.status, preview.json.data.dryRun, preview.json.data.wouldPost.length], [200, true, 2]);
  assert.equal(s.gh.reviews.length, 0, 'a preview never posts');

  s.gh.headSha = 'f'.repeat(40);
  const stale = await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true });
  assert.equal(stale.status, 409);
  assert.equal(stale.json.error.details.currentSha, 'f'.repeat(40));
  assert.equal(s.gh.reviews.length, 0);

  s.gh.headSha = fixture('user-search-api').pr.headSha;
  const done = await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true });
  assert.deepEqual([done.status, done.json.data.published, done.json.data.mode], [200, 2, 'review']);
  const posted = s.gh.reviews[0];
  assert.equal(posted.payload.commitId, fixture('user-search-api').pr.headSha);
  assert.equal(posted.payload.comments.length, 2);
  assert.ok(posted.payload.comments.every((c) => c.side === 'RIGHT' && c.path && c.line > 0 && /A person approved this comment/.test(c.body)));
  assert.ok(!JSON.stringify(posted).includes('Sup3rS3cret'));
  const after = (await s.call('GET', `/api/analyses/${id}/findings`)).json.data;
  assert.equal(after.filter((f) => f.publishedAt).length, 2);
  assert.equal((await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true })).status, 400, 'no double posting');
  assert.equal((await s.call('PATCH', `/api/findings/${one.id}`, { reviewStatus: 'dismissed' })).status, 409, 'published findings cannot be withdrawn here');
  await s.close();
});

test('publishing falls back to one summary comment if GitHub rejects a line anchor', async () => {
  const s = await setup();
  const id = idOf(await analyze(s));
  const [one] = (await s.call('GET', `/api/analyses/${id}/findings`)).json.data;
  await s.call('PATCH', `/api/findings/${one.id}`, { reviewStatus: 'approved' });
  s.gh.reviewFailure = new AppError(422, 'github_unprocessable', 'line could not be resolved');
  const r = await s.call('POST', `/api/analyses/${id}/publish`, { confirm: true });
  assert.deepEqual([r.status, r.json.data.mode], [200, 'summary']);
  assert.equal(s.gh.issueComments.length, 1);
  assert.match(s.gh.issueComments[0].body, new RegExp(one.path));
  await s.close();
});

test('demo analyses can never be published, and unfinished ones cannot either', async () => {
  const s = await setup();
  const demo = await s.call('POST', '/api/demo/analyses', { fixtureId: 'user-search-api' });
  await s.t.container.analysisService.idle();
  const demoId = idOf(demo);
  const [f] = (await s.call('GET', `/api/analyses/${demoId}/findings`)).json.data;
  await s.call('PATCH', `/api/findings/${f.id}`, { reviewStatus: 'approved' });
  const r = await s.call('POST', `/api/analyses/${demoId}/publish`, { confirm: true });
  assert.equal(r.status, 400);
  assert.match(r.json.error.message, /Demo/);

  const repo = await s.t.store.upsertRepository({ owner: 'x', name: 'y' });
  const pr = await s.t.store.upsertPullRequest({ repositoryId: repo.id, number: 5, title: 't', headSha: 'abc' });
  const queued = await s.t.store.createAnalysis({ pullRequestId: pr.id, headSha: 'abc', mode: 'live' });
  assert.equal((await s.call('POST', `/api/analyses/${queued}/publish`, { confirm: true })).status, 409);
  await s.close();
});

test('demo mode lists samples and is clearly labelled as scripted, not Gemini', async () => {
  const s = await setup({ script: null });
  const list = (await s.call('GET', '/api/demo/fixtures')).json.data;
  assert.deepEqual(list.map((x) => x.id).sort(), ['docs-injection-attempt', 'profile-card-refactor', 'user-search-api']);
  assert.equal((await s.call('POST', '/api/demo/analyses', { fixtureId: 'nope' })).status, 404);
  assert.equal((await s.call('POST', '/api/demo/analyses', { fixtureId: '../x' })).status, 400);
  const id = idOf(await s.call('POST', '/api/demo/analyses', { fixtureId: 'profile-card-refactor' }));
  await s.t.container.analysisService.idle();
  const a = (await s.call('GET', `/api/analyses/${id}`)).json.data;
  assert.deepEqual([a.mode, a.repository.isDemo, a.status], ['demo', true, 'completed']);
  assert.match(a.llm.model, /not Gemini/);
  assert.match((await s.call('GET', `/api/analyses/${id}/report`)).json.data.content, /DEMO analysis/);
  await s.close();
});

test('settings and logs never expose secrets', async () => {
  const gemini = 'AIza' + 'k'.repeat(35);
  const github = 'ghp_' + 'Q'.repeat(36);
  const s = await setup({ env: { GEMINI_API_KEY: gemini, GITHUB_TOKEN: github, GITHUB_WEBHOOK_SECRET: 'whsec_super_secret_value' },
    script: { failStepWith: new LlmError('llm_error', `request to model failed using key ${gemini}`) } });
  const id = idOf(await analyze(s));
  const dump = JSON.stringify([(await s.call('GET', '/api/settings')).json, (await s.call('GET', `/api/analyses/${id}`)).json, (await s.call('GET', `/api/analyses/${id}/steps`)).json, (await s.call('GET', '/api/integrations/github')).json]);
  for (const secret of [gemini, github, TOKEN, 'whsec_super_secret_value']) {
    assert.ok(!dump.includes(secret), 'API output leaked a secret');
    assert.ok(!s.t.logs.join('\n').includes(secret), 'logs leaked a secret');
  }
  const settings = (await s.call('GET', '/api/settings')).json.data;
  assert.deepEqual([settings.geminiConfigured, settings.githubConfigured, settings.authRequired], [true, true, true]);
  await s.close();
});

test('rate limiting: the analysis endpoint and the whole API have limits', async () => {
  const s = await setup({ env: { ANALYZE_RATE_LIMIT_PER_HOUR: '2' } });
  await s.call('POST', '/api/analyses', BODY);
  await s.call('POST', '/api/analyses', BODY);
  const third = await s.call('POST', '/api/analyses', BODY);
  assert.deepEqual([third.status, third.json.error.code], [429, 'rate_limited']);
  assert.equal((await s.call('GET', '/api/analyses')).status, 200, 'other endpoints are not affected by the analysis limit');
  await s.close();
  const g = await setup({ env: { RATE_LIMIT_PER_MIN: '3' } });
  const statuses = [];
  for (let i = 0; i < 5; i += 1) statuses.push((await g.call('GET', '/api/health')).status);
  assert.deepEqual(statuses, [200, 200, 200, 429, 429]);
  await g.close();
});

test('CORS only allows configured origins; security headers are set', async () => {
  const s = await setup();
  const ok = await s.call('GET', '/api/health', undefined, { Origin: 'http://localhost:5173' });
  assert.equal(ok.headers.get('access-control-allow-origin'), 'http://localhost:5173');
  const bad = await s.call('GET', '/api/health', undefined, { Origin: 'https://evil.example' });
  assert.equal(bad.headers.get('access-control-allow-origin'), null);
  assert.equal(ok.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(ok.headers.get('x-powered-by'), null);
  await s.close();
});

// ------------------------------------------------------------------------ webhooks
const SECRET = 'whsec_test_secret_value';
const hook = (s, payload, { event = 'pull_request', delivery = 'd-1', secret = SECRET, raw } = {}) => {
  const body = raw ?? JSON.stringify(payload);
  return s.call('POST', '/api/webhooks/github', body, { 'x-github-event': event, 'x-github-delivery': delivery, 'x-hub-signature-256': signPayload(secret, Buffer.from(body)) });
};
const prEvent = (over = {}) => ({ action: 'opened', repository: { name: 'shop-api', private: false, owner: { login: 'demo-org' } }, pull_request: { number: 101 }, ...over });

test('webhooks: signature is mandatory, the body is validated, ping works', async () => {
  const off = await setup();
  const unconfigured = await off.call('POST', '/api/webhooks/github', '{}', { 'x-github-event': 'ping' });
  assert.deepEqual([unconfigured.status, unconfigured.json.error.code], [503, 'webhooks_not_configured']);
  await off.close();

  const s = await setup({ env: { GITHUB_WEBHOOK_SECRET: SECRET } });
  const unsigned = await api(s.server.base)('POST', '/api/webhooks/github', '{"action":"opened"}', { 'x-github-event': 'pull_request' });
  assert.deepEqual([unsigned.status, unsigned.json.error.code], [401, 'unauthorized']);
  assert.equal((await hook(s, prEvent(), { secret: 'wrong-secret' })).status, 401);
  assert.deepEqual((await hook(s, {}, { event: 'ping', delivery: 'p1' })).json.data, { status: 'pong' });
  assert.equal((await hook(s, null, { raw: '{broken', delivery: 'b1' })).status, 400);
  assert.equal((await hook(s, prEvent({ repository: { name: '../x', owner: { login: 'a' } } }), { delivery: 'm1' })).status, 400);
  assert.equal((await hook(s, prEvent({ action: 'closed' }), { delivery: 'c1' })).json.data.status, 'ignored');
  assert.equal((await hook(s, {}, { event: 'issues', delivery: 'i1' })).json.data.status, 'ignored');
  await s.close();
});

test('webhooks: analysis only starts when AUTO_ANALYZE_ON_WEBHOOK is on, and redeliveries are ignored', async () => {
  const off = await setup({ env: { GITHUB_WEBHOOK_SECRET: SECRET } });
  const received = await hook(off, prEvent());
  assert.deepEqual([received.status, received.json.data.status, received.json.data.analysis], [202, 'received', null]);
  assert.equal((await off.call('GET', '/api/analyses')).json.meta.total, 0);
  await off.close();

  const on = await setup({ env: { GITHUB_WEBHOOK_SECRET: SECRET, AUTO_ANALYZE_ON_WEBHOOK: 'true' } });
  const started = await hook(on, prEvent(), { delivery: 'same-delivery' });
  assert.deepEqual([started.status, started.json.data.status], [202, 'started']);
  assert.equal((await hook(on, prEvent(), { delivery: 'same-delivery' })).json.data.status, 'duplicate_delivery');
  await on.t.container.analysisService.idle();
  assert.equal((await on.call('GET', '/api/analyses')).json.meta.total, 1);
  assert.equal(on.gh.reviews.length, 0, 'a webhook never publishes anything to GitHub');
  await on.close();
});

test('webhooks: private repositories are never sent to the AI automatically', async () => {
  const s = await setup({ env: { GITHUB_WEBHOOK_SECRET: SECRET, AUTO_ANALYZE_ON_WEBHOOK: 'true' } });
  const r = await hook(s, prEvent({ repository: { name: 'shop-api', private: true, owner: { login: 'demo-org' } } }));
  await s.t.container.analysisService.idle();
  const a = (await s.call('GET', `/api/analyses/${r.json.data.analysisId}`)).json.data;
  assert.equal(a.llm.used, false);
  assert.equal(a.llm.skippedReason, 'disabled_by_request');
  await s.close();
});
