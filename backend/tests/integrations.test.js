import assert from 'node:assert/strict';
import { createVerify, generateKeyPairSync } from 'node:crypto';
import { test } from 'node:test';
import { GeminiProvider, classifyGeminiError, toGeminiContents } from '../src/integrations/gemini.js';
import { GitHubClient, createAppJwt } from '../src/integrations/github.js';
import { signPayload, verifyGithubSignature } from '../src/integrations/webhookSignature.js';
import { LlmError } from '../src/integrations/llmErrors.js';
import { createLogger } from '../src/utils/logger.js';
import { testConfig } from './helpers.js';

// ---------------------------------------------------------------- Gemini adapter (fake SDK client)
const fakeClient = (respond) => { const calls = []; return { calls, models: { generateContent: async (p) => { calls.push(p); return respond(p); } } }; };

test('gemini: tool declarations go out, function calls and token usage come back', async () => {
  const raw = { role: 'model', parts: [{ functionCall: { name: 'read_diff', args: { path: 'a.js' } } }] };
  const client = fakeClient(() => ({ functionCalls: [{ id: 'c1', name: 'read_diff', args: { path: 'a.js' } }], text: '', usageMetadata: { totalTokenCount: 321 }, candidates: [{ content: raw }] }));
  const provider = new GeminiProvider({ apiKey: 'k', model: 'test-model', client });
  const decl = [{ name: 'read_diff', description: 'd', parametersJsonSchema: { type: 'object', properties: {} } }];
  const out = await provider.runStep({ systemPrompt: 'sys', history: [{ role: 'user', text: 'hi' }], toolDeclarations: decl, signal: AbortSignal.timeout(1000) });
  assert.deepEqual(out.calls, [{ id: 'c1', name: 'read_diff', args: { path: 'a.js' } }]);
  assert.equal(out.usage.totalTokens, 321);
  assert.equal(out.raw, raw);
  const sent = client.calls[0];
  assert.equal(sent.model, 'test-model');
  assert.deepEqual(sent.config.tools, [{ functionDeclarations: decl }]);
  assert.equal(sent.config.systemInstruction, 'sys');
  assert.ok(sent.config.abortSignal);
  assert.equal(sent.config.toolConfig.functionCallingConfig.mode, 'AUTO');
});

test('gemini: history is converted faithfully (raw model content reused, tool results grouped)', () => {
  const raw = { role: 'model', parts: [{ functionCall: { name: 'a', args: {} }, thoughtSignature: 'sig' }] };
  const contents = toGeminiContents([
    { role: 'user', text: 'start' },
    { role: 'model', calls: [{ name: 'a', args: {} }, { name: 'b', args: { x: 1 } }], raw },
    { role: 'tool', results: [{ name: 'a', response: { result: 'ra' } }, { name: 'b', response: { error: 'eb' } }] },
    { role: 'model', text: 'done' },
  ]);
  assert.equal(contents[1], raw, 'Gemini content (with thought signatures) must be sent back unchanged');
  assert.deepEqual(contents[2].parts.map((p) => p.functionResponse.name), ['a', 'b']);
  assert.equal(contents[2].role, 'user');
  assert.deepEqual(contents[3], { role: 'model', parts: [{ text: 'done' }] });
});

test('gemini: synthesis asks for JSON matching our schema and offers no tools', async () => {
  const client = fakeClient(() => ({ text: '{"findings":[]}', usageMetadata: { totalTokenCount: 5 } }));
  const provider = new GeminiProvider({ apiKey: 'k', model: 'm', client });
  const out = await provider.synthesize({ systemPrompt: 's', history: [{ role: 'user', text: 'x' }], schema: { type: 'object' }, signal: AbortSignal.timeout(1000) });
  assert.equal(out.text, '{"findings":[]}');
  const cfg = client.calls[0].config;
  assert.equal(cfg.responseMimeType, 'application/json');
  assert.deepEqual(cfg.responseJsonSchema, { type: 'object' });
  assert.equal(cfg.tools, undefined);
});

test('gemini: SDK errors become typed errors (bad key, quota, timeout) and never leak the key', async () => {
  const cases = [[{ status: 401, message: 'nope' }, 'llm_auth_error'], [{ status: 403, message: 'denied' }, 'llm_auth_error'],
    [{ status: 400, message: 'API key not valid. Please pass a valid API key.' }, 'llm_auth_error'], [{ status: 429, message: 'quota' }, 'llm_rate_limited'],
    [{ name: 'AbortError', message: 'aborted' }, 'llm_timeout'], [{ status: 500, message: 'boom' }, 'llm_error']];
  for (const [err, code] of cases) assert.equal(classifyGeminiError(err).code, code);
  const leaky = classifyGeminiError({ status: 500, message: 'failed for key AIza' + 'b'.repeat(35) });
  assert.ok(!leaky.message.includes('AIza'));
  const provider = new GeminiProvider({ apiKey: 'k', model: 'm', client: { models: { generateContent: async () => { throw Object.assign(new Error('bad'), { status: 401 }); } } } });
  await assert.rejects(provider.runStep({ systemPrompt: 's', history: [], toolDeclarations: [] }), (e) => e instanceof LlmError && e.code === 'llm_auth_error');
});

// ---------------------------------------------------------------- GitHub client (fake fetch)
function ghClient({ responses, env = {}, sleeps = [] }) {
  const calls = [];
  const queue = [...responses];
  const fetchImpl = async (url, init) => {
    calls.push({ url, init });
    const next = typeof queue[0] === 'function' ? queue.shift() : queue.shift();
    if (next instanceof Error) throw next;
    return typeof next === 'function' ? next(url, init) : next;
  };
  const config = testConfig({ GITHUB_TOKEN: 'ghp_test_token_value_123456', ...env });
  const logger = createLogger({ level: 'silent', secrets: config.secrets });
  return { client: new GitHubClient({ config, fetchImpl, logger, sleep: async (ms) => sleeps.push(ms) }), calls, sleeps };
}
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const PR = { number: 7, title: 'T', user: { login: 'dev' }, base: { ref: 'main', repo: { private: false } }, head: { ref: 'f', sha: 'abc123' }, html_url: 'u', state: 'open', changed_files: 2, merged: false };

test('github: pull request is normalized and the token is sent only in the Authorization header', async () => {
  const { client, calls } = ghClient({ responses: [json(PR)] });
  const pr = await client.getPullRequest('o', 'r', 7);
  assert.deepEqual([pr.number, pr.headSha, pr.author, pr.changedFiles, pr.isPrivate], [7, 'abc123', 'dev', 2, false]);
  assert.equal(calls[0].init.headers.Authorization, 'Bearer ghp_test_token_value_123456');
  assert.ok(!calls[0].url.includes('ghp_'));
  assert.ok(calls[0].init.signal, 'every request has a timeout');
});

test('github: errors are mapped to clear codes', async () => {
  const cases = [[json({}, 404), 404, 'not_found'], [json({}, 401), 502, 'github_auth_failed'], [json({}, 403), 403, 'github_forbidden'],
    [json({ message: 'x' }, 422), 422, 'github_unprocessable'], [json({}, 418), 502, 'github_error']];
  for (const [response, status, code] of cases) {
    const { client } = ghClient({ responses: [response] });
    await assert.rejects(client.getPullRequest('o', 'r', 1), (e) => e.status === status && e.code === code, code);
  }
});

test('github: rate limits are detected, reported with reset info, and short waits are retried once', async () => {
  const reset = Math.floor(Date.now() / 1000) + 600;
  const exhausted = ghClient({ responses: [json({ message: 'API rate limit exceeded' }, 403, { 'x-ratelimit-remaining': '0', 'x-ratelimit-reset': String(reset) })] });
  await assert.rejects(exhausted.client.getPullRequest('o', 'r', 1), (e) => e.status === 429 && e.code === 'github_rate_limited' && e.details.resetAt === new Date(reset * 1000).toISOString());
  const long = ghClient({ responses: [json({}, 429, { 'retry-after': '60' })] });
  await assert.rejects(long.client.getPullRequest('o', 'r', 1), (e) => e.details.retryAfterSeconds === 60);
  assert.equal(long.sleeps.length, 0, 'does not sleep for a long retry-after');
  const short = ghClient({ responses: [json({}, 429, { 'retry-after': '1' }), json(PR)] });
  assert.equal((await short.client.getPullRequest('o', 'r', 1)).number, 7);
  assert.deepEqual(short.sleeps, [1000]);
});

test('github: server errors and network failures are retried for reads, then reported', async () => {
  const flaky = ghClient({ responses: [json({}, 503), new Error('socket hang up'), json(PR)] });
  assert.equal((await flaky.client.getPullRequest('o', 'r', 1)).number, 7);
  assert.equal(flaky.calls.length, 3);
  const down = ghClient({ responses: [new Error('x'), new Error('x'), new Error('x')] });
  await assert.rejects(down.client.getPullRequest('o', 'r', 1), (e) => e.code === 'github_unreachable');
  const post = ghClient({ responses: [json({}, 503), json({ id: 1 })] });
  await assert.rejects(post.client.createReview('o', 'r', 1, { commitId: 'a', body: 'b', comments: [] }), (e) => e.code === 'github_error');
  assert.equal(post.calls.length, 1, 'writes are never retried automatically');
});

test('github: file lists are paginated and capped, missing patches are preserved as null', async () => {
  const page = (n, start) => json(Array.from({ length: n }, (_, i) => ({ filename: `f${start + i}.js`, status: 'modified', additions: 1, deletions: 0, patch: start + i === 5 ? undefined : '@@ -1 +1 @@\n+x' })));
  const { client, calls } = ghClient({ responses: [page(100, 0), page(30, 100)] });
  const { files, totalChangedFiles } = await client.listFiles('o', 'r', 1, { maxFiles: 500, expectedTotal: 400 });
  assert.equal(files.length, 130);
  assert.equal(totalChangedFiles, 400, 'we know the list was shorter than the PR');
  assert.equal(files[5].patch, null);
  assert.ok(calls[1].url.includes('page=2'));
  const capped = ghClient({ responses: [page(100, 0)] });
  assert.equal((await capped.client.listFiles('o', 'r', 1, { maxFiles: 40 })).files.length, 40);
});

test('github: file content uses the raw media type, and handles missing, huge and directory responses', async () => {
  const { client, calls } = ghClient({ responses: [new Response('hello\n', { headers: { 'content-type': 'text/plain' } })] });
  assert.equal(await client.getFileContent('o', 'r', 'src/a b.js', 'sha1'), 'hello\n');
  assert.match(calls[0].url, /contents\/src\/a%20b\.js\?ref=sha1/);
  assert.equal(calls[0].init.headers.Accept, 'application/vnd.github.raw+json');
  assert.equal(await ghClient({ responses: [json({}, 404)] }).client.getFileContent('o', 'r', 'x', 's'), null);
  assert.equal(await ghClient({ responses: [new Response('x', { headers: { 'content-length': '999999' } })] }).client.getFileContent('o', 'r', 'x', 's', { maxBytes: 100 }), null);
  assert.equal(await ghClient({ responses: [json([{ name: 'dir-entry' }])] }).client.getFileContent('o', 'r', 'dir', 's'), null);
});

test('github: review payload shape and 422 handling', async () => {
  const ok = ghClient({ responses: [json({ id: 55 })] });
  const comments = [{ path: 'a.js', line: 3, side: 'RIGHT', body: 'b' }];
  assert.deepEqual(await ok.client.createReview('o', 'r', 9, { commitId: 'sha', body: 'sum', comments }), { id: 55 });
  assert.deepEqual(JSON.parse(ok.calls[0].init.body), { commit_id: 'sha', body: 'sum', event: 'COMMENT', comments });
  assert.match(ok.calls[0].url, /\/repos\/o\/r\/pulls\/9\/reviews$/);
  const bad = ghClient({ responses: [json({ message: 'Line could not be resolved' }, 422)] });
  await assert.rejects(bad.client.createReview('o', 'r', 9, { commitId: 'sha', body: 's', comments }), (e) => e.status === 422);
});

test('github: not configured gives a clear 503; status() never exposes the token', async () => {
  const none = new GitHubClient({ config: testConfig({}), fetchImpl: async () => json({}), logger: createLogger({ level: 'silent' }) });
  await assert.rejects(none.getPullRequest('o', 'r', 1), (e) => e.status === 503 && e.code === 'github_not_configured');
  assert.equal((await none.status()).configured, false);
  const { client } = ghClient({ responses: [json({ resources: { core: { limit: 5000, remaining: 4990, reset: 1893456000 } } })] });
  const status = await client.status();
  assert.equal(status.rateLimit.remaining, 4990);
  assert.ok(!JSON.stringify(status).includes('ghp_test_token'));
});

test('github app: signs a short-lived RS256 JWT, exchanges it for an installation token, and caches it', async () => {
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' });
  const jwt = createAppJwt({ appId: 12345, privateKey: pem, now: 1_700_000_000 });
  const [h, p, s] = jwt.split('.');
  assert.deepEqual(JSON.parse(Buffer.from(h, 'base64url')), { alg: 'RS256', typ: 'JWT' });
  const claims = JSON.parse(Buffer.from(p, 'base64url'));
  assert.equal(claims.iss, '12345');
  assert.ok(claims.exp - claims.iat <= 600);
  assert.ok(createVerify('RSA-SHA256').update(`${h}.${p}`).verify(publicKey, s, 'base64url'));

  const expires = new Date(Date.now() + 3600_000).toISOString();
  const { client, calls } = ghClient({
    env: { GITHUB_TOKEN: '', GITHUB_APP_ID: '12345', GITHUB_APP_PRIVATE_KEY: pem.replace(/\n/g, '\\n') },
    responses: [json({ id: 777 }), json({ token: 'ghs_install_token_value', expires_at: expires }, 201), json(PR), json(PR)],
  });
  assert.equal(client.method, 'app');
  await client.getPullRequest('o', 'r', 7);
  await client.getPullRequest('o', 'r', 7);
  assert.match(calls[0].url, /\/repos\/o\/r\/installation$/);
  assert.match(calls[1].url, /\/app\/installations\/777\/access_tokens$/);
  assert.equal(calls[2].init.headers.Authorization, 'Bearer ghs_install_token_value');
  assert.equal(calls.length, 4, 'the installation token is reused for the second request');
});

// ---------------------------------------------------------------- webhook signatures
test('webhook signature: valid, tampered, malformed and missing signatures', () => {
  const body = Buffer.from('{"action":"opened"}');
  const good = signPayload('secret', body);
  assert.equal(verifyGithubSignature('secret', body, good), true);
  assert.equal(verifyGithubSignature('secret', Buffer.from('{"action":"closed"}'), good), false);
  assert.equal(verifyGithubSignature('other', body, good), false);
  for (const bad of [undefined, '', 'sha256=', 'sha256=zz', 'sha1=' + good.slice(7), good.slice(7), good + '00']) assert.equal(verifyGithubSignature('secret', body, bad), false);
  assert.equal(verifyGithubSignature('', body, good), false);
});
