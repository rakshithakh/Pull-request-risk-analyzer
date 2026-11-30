import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ConfigError, loadConfig } from '../src/config/env.js';
import { createLogger, redact } from '../src/utils/logger.js';
import { addedLines, isSkippedPath, parsePatch, resolveAnchor, visibleNewLines } from '../src/utils/diff.js';
import { buildPatch, defineFixture } from '../src/demo/fixtureSource.js';
import { findSecrets, maskSecrets } from '../src/agent/secrets.js';
import { RISK_MODEL, computeRisk, riskCategory } from '../src/agent/riskScore.js';
import { stableFindingKey } from '../src/utils/hash.js';
import { validateId, validatePublish, validateStartAnalysis, validateReviewFinding } from '../src/validators/analysisValidators.js';

// ---- configuration -------------------------------------------------------------------
test('config: production refuses to start without a strong API token, or with memory DB, or wildcard CORS', () => {
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x' }), (e) => e instanceof ConfigError && /API_TOKEN/.test(e.message));
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DB_MODE: 'memory', API_TOKEN: 'a'.repeat(20) }), /memory/);
  assert.throws(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', API_TOKEN: 'a'.repeat(20), CORS_ORIGINS: '*' }), /CORS_ORIGINS/);
  assert.doesNotThrow(() => loadConfig({ NODE_ENV: 'production', DATABASE_URL: 'postgres://x', API_TOKEN: 'a'.repeat(20) }));
});

test('config: bad numbers are all reported together, defaults apply otherwise', () => {
  assert.throws(() => loadConfig({ DB_MODE: 'memory', PORT: 'abc', AGENT_MAX_ITERATIONS: '0' }), (e) => e.problems.length === 2);
  const c = loadConfig({ DB_MODE: 'memory' });
  assert.equal(c.agent.maxIterations, 6);
  assert.equal(c.gemini.model.length > 0, true);
});

test('config: secrets are collected for redaction and the config is frozen', () => {
  const c = loadConfig({ DB_MODE: 'memory', GEMINI_API_KEY: 'AIza' + 'x'.repeat(35), GITHUB_TOKEN: 'tok_' + 'y'.repeat(20) });
  assert.equal(c.secrets.length, 2);
  assert.throws(() => { 'use strict'; c.port = 1; });
});

// ---- logging ---------------------------------------------------------------------------
test('logger: secrets never appear in log output', () => {
  const lines = [];
  const logger = createLogger({ secrets: ['super-secret-value-123'], write: (l) => lines.push(l) });
  logger.info('using super-secret-value-123 now', { authorization: 'Bearer abc', nested: { apiKey: 'k', note: 'x super-secret-value-123 y' }, ghp: 'ghp_' + 'A'.repeat(36) });
  logger.error('boom', { error: new Error('failed with super-secret-value-123') });
  const out = lines.join('\n');
  assert.ok(!out.includes('super-secret-value-123'));
  assert.ok(!out.includes('Bearer abc'));
  assert.ok(!out.includes('ghp_AAAA'));
  assert.match(out, /REDACTED/);
});

test('logger: redact limits depth and handles arrays', () => {
  const deep = { a: { b: { c: { d: { e: { f: { g: 'x' } } } } } } };
  assert.ok(JSON.stringify(redact(deep)).includes('depth limit'));
  assert.deepEqual(redact(['a', 'sk'], ['sk']), ['a', '[REDACTED]']);
});

// ---- diffs ---------------------------------------------------------------------------------
test('diff: parsePatch numbers added, removed and context lines', () => {
  const hunks = parsePatch('@@ -10,3 +10,4 @@ fn\n a\n-b\n+c\n+d\n e\n\\ No newline at end of file');
  assert.deepEqual(hunks[0].lines.map((l) => [l.kind, l.oldLine, l.newLine]), [[' ', 10, 10], ['-', 11, null], ['+', null, 11], ['+', null, 12], [' ', 12, 13]]);
  assert.deepEqual([...addedLines(hunks)], [[11, 'c'], [12, 'd']]);
  assert.deepEqual([...visibleNewLines(hunks)].sort((a, b) => a - b), [10, 11, 12, 13]);
});

test('diff: resolveAnchor keeps, relocates, or rejects a quote', () => {
  const added = new Map([[5, 'const q = db.query(sql);'], [9, 'return rows[0];']]);
  assert.deepEqual(resolveAnchor({ evidence: 'db.query(sql)', line: 5 }, added), { line: 5, relocated: false });
  assert.deepEqual(resolveAnchor({ evidence: 'return rows[0]', line: 2 }, added), { line: 9, relocated: true });
  assert.equal(resolveAnchor({ evidence: 'nothing like this', line: 5 }, added), null);
  assert.equal(resolveAnchor({ evidence: 'ab', line: 5 }, added), null); // too short to be meaningful
  const ambiguous = new Map([[1, 'x = foo();'], [2, 'y = foo();']]);
  assert.equal(resolveAnchor({ evidence: 'foo()', line: 7 }, ambiguous), null); // two matches: refuse to guess
});

test('diff: generated patches parse back to exactly the changed lines', () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  const patch = buildPatch(lines, [[5, 6], [20, 21]]);
  const hunks = parsePatch(patch);
  assert.equal(hunks.length, 2);
  assert.deepEqual([...addedLines(hunks).keys()], [5, 6, 20, 21]);
  for (const h of hunks) {
    // The counts in "@@ -a,b +c,d @@" must match the lines actually in the hunk.
    const [, oldCount, newCount] = /@@ -\d+,(\d+) \+\d+,(\d+) @@/.exec(h.header);
    assert.equal(h.lines.filter((l) => l.kind !== '+').length, Number(oldCount));
    assert.equal(h.lines.filter((l) => l.kind !== '-').length, Number(newCount));
  }
});

test('diff: lock files, build output and binaries are skipped', () => {
  for (const p of ['package-lock.json', 'a/node_modules/x.js', 'dist/app.js', 'logo.png', 'x.min.js']) assert.ok(isSkippedPath(p), p);
  assert.ok(!isSkippedPath('src/app.js'));
});

// ---- secrets -----------------------------------------------------------------------------------
test('secrets: well-known formats are found and masked (test values are assembled at runtime)', () => {
  const aws = 'AKIA' + 'ZXCVBNMASDFGHJKL';
  const gh = 'ghp_' + 'Ab1Cd2Ef3Gh4Ij5Kl6Mn7Op8Qr9St0Uv1Wx2';
  for (const [line, rule] of [[`const k = "${aws}";`, 'aws-access-key-id'], [`token: '${gh}'`, 'github-token'], ['-----BEGIN RSA ' + 'PRIVATE KEY-----', 'private-key'],
    ['const u = "postgres://admin:hunter22pw@db.internal/app";', 'url-credentials'], ["const apiKey = 'Zx81!qLm20Vb77Rt';", 'generic-secret-assignment']]) {
    assert.ok(findSecrets(line).some((h) => h.ruleId === rule), `${rule} in: ${line}`);
  }
  const masked = maskSecrets(`const k = "${aws}"; // keep this comment`);
  assert.ok(!masked.includes(aws));
  assert.ok(masked.includes('keep this comment'));
});

test('secrets: placeholders, env lookups and low-entropy values are not flagged', () => {
  for (const line of ['const apiKey = process.env.API_KEY;', "const token = 'your_token_here';", "password = 'changeme-changeme'",
    "const secret = 'aaaaaaaaaaaa';", "const id = '" + 'AKIA' + "IOSFODNN7EXAMPLE';", 'const message = "hello world";']) {
    assert.equal(findSecrets(line).length, 0, line);
  }
});

// ---- risk score ------------------------------------------------------------------------------------
const finding = (o = {}) => ({ title: 't', path: 'src/a.js', category: 'logic_bug', severity: 'medium', confidence: 'high', verificationStatus: 'confirmed', reviewStatus: 'pending', ...o });

test('risk: formula matches the documentation for a single finding', () => {
  const r = computeRisk([finding({ severity: 'high', category: 'injection' })]);
  const expected = Math.round(100 * (1 - Math.exp(-(20 * 1 * 1 * 1.25) / RISK_MODEL.scale)));
  assert.equal(r.score, expected);
  assert.equal(r.category, riskCategory(expected));
  assert.equal(r.breakdown.bySeverity.high, 1);
});

test('risk: deterministic, bounded, and never decreases when a finding is added', () => {
  const base = [finding({ severity: 'low' }), finding({ severity: 'medium' })];
  assert.deepEqual(computeRisk(base), computeRisk(structuredClone(base)));
  let previous = 0;
  const many = [];
  for (let i = 0; i < 40; i += 1) {
    many.push(finding({ severity: 'critical', category: 'secrets' }));
    const { score } = computeRisk(many);
    assert.ok(score >= previous && score <= 100);
    previous = score;
  }
  assert.equal(computeRisk([]).score, 0);
  assert.equal(computeRisk([]).category, 'low');
});

test('risk: verification, dismissal and false positives change the score as documented', () => {
  const confirmed = computeRisk([finding({ severity: 'high' })]).score;
  const unverified = computeRisk([finding({ severity: 'high', verificationStatus: 'unverified' })]).score;
  assert.ok(unverified < confirmed);
  assert.equal(computeRisk([finding({ severity: 'critical', reviewStatus: 'dismissed' })]).score, 0);
  assert.equal(computeRisk([finding({ severity: 'critical', verificationStatus: 'false_positive' })]).score, 0);
  const sensitive = computeRisk([finding({ severity: 'medium', path: 'src/auth/login.js' })]).score;
  assert.ok(sensitive > computeRisk([finding({ severity: 'medium', path: 'src/util.js' })]).score);
});

test('risk: category thresholds and incomplete-diff warning', () => {
  assert.deepEqual([19, 20, 44, 45, 69, 70, 100].map(riskCategory), ['low', 'moderate', 'moderate', 'high', 'high', 'critical', 'critical']);
  assert.ok(computeRisk([], { incomplete: true }).breakdown.reasons.some((r) => /incomplete/i.test(r)));
});

// ---- ids and validators -----------------------------------------------------------------------------
test('finding IDs are stable for the same code and differ otherwise', () => {
  const a = stableFindingKey({ repo: 'o/r', path: 'a.js', category: 'injection', lineText: '  eval(x) ' });
  assert.equal(a, stableFindingKey({ repo: 'o/r', path: 'a.js', category: 'injection', lineText: 'EVAL(x)' }));
  assert.notEqual(a, stableFindingKey({ repo: 'o/r', path: 'b.js', category: 'injection', lineText: 'eval(x)' }));
  assert.match(a, /^F-[0-9a-f]{10}$/);
});

test('validators reject unsafe or malformed input', () => {
  assert.deepEqual(validateStartAnalysis({ owner: 'acme', repo: 'api', number: 7 }), { owner: 'acme', repo: 'api', number: 7, useAi: true, confirmPrivateRepoAi: false });
  for (const bad of [{ owner: '../x', repo: 'api', number: 1 }, { owner: '..', repo: 'api', number: 1 }, { owner: 'a', repo: '.', number: 1 }, { owner: 'a', repo: 'b/c', number: 1 }, { owner: 'a', repo: 'b', number: 0 },
    { owner: 'a', repo: 'b', number: 1.5 }, { owner: 'a', repo: 'b', number: '1; drop' }, { owner: 'a', repo: 'b', number: 1, useAi: 'yes' }, null, []]) {
    assert.throws(() => validateStartAnalysis(bad), (e) => e.status === 400, JSON.stringify(bad));
  }
  assert.throws(() => validateId('not-a-uuid'), (e) => e.status === 400);
  assert.throws(() => validateReviewFinding({ reviewStatus: 'merged' }), (e) => e.status === 400);
  assert.equal(validatePublish({}).confirm, false);
  assert.throws(() => validatePublish({ findingIds: ['x'] }), (e) => e.status === 400);
});

test('fixtures: defineFixture builds consistent diffs and contents', () => {
  const fx = defineFixture({ id: 'x', files: [{ path: 'a.js', content: 'a\nb\nc\nd\ne\n', changed: [[2, 3]] }, { path: 'b.js', content: 'x\ny\n' }] });
  assert.equal(fx.githubFiles[0].status, 'modified');
  assert.equal(fx.githubFiles[1].status, 'added');
  assert.deepEqual([...addedLines(parsePatch(fx.githubFiles[0].patch)).keys()], [2, 3]);
  assert.equal(fx.contents.get('b.js'), 'x\ny\n');
});
