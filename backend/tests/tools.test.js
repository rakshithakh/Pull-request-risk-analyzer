import assert from 'node:assert/strict';
import { chmod, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { createToolRegistry } from '../src/agent/tools/index.js';
import { runEslintIsolated } from '../src/agent/tools/eslintTool.js';
import { ToolArgError } from '../src/agent/tools/toolUtils.js';
import { defineFixture } from '../src/demo/fixtureSource.js';
import { contextFor, fixture, testConfig } from './helpers.js';

const { config, context } = await contextFor(fixture('user-search-api'));
const registry = createToolRegistry({ config });
const ctxFor = (c = context, cfg = config, extra = {}) => ({ files: c.files, config: cfg, getFileContent: c.getFileContent, completeness: c.completeness, ...extra });
const call = async (name, args = {}, c = context, cfg = config, extra = {}) => {
  const tool = registry.get(name);
  const ctx = ctxFor(c, cfg, extra);
  return tool.run(tool.validate(args, ctx), ctx);
};
const PATH = 'src/routes/users.js';

test('registry: the model can only call the five read-only tools; scanners are orchestrator-only', () => {
  assert.deepEqual([...registry.modelToolNames()].sort(), ['list_changed_files', 'read_diff', 'read_file_context', 'search_context', 'verify_finding']);
  assert.ok(registry.baselineTools().includes('run_eslint'));
  assert.equal(registry.get('run_shell'), undefined);
  assert.equal(registry.get('read_file'), undefined);
  assert.ok(registry.declarationsForModel().every((d) => d.parametersJsonSchema && d.name && d.description));
});

test('registry: semgrep is only available when configured', () => {
  assert.ok(!registry.baselineTools().includes('run_semgrep'));
  const withSemgrep = createToolRegistry({ config: testConfig({ SEMGREP_PATH: '/usr/bin/semgrep', SEMGREP_CONFIG: 'p/javascript' }) });
  assert.ok(withSemgrep.baselineTools().includes('run_semgrep'));
  assert.ok(!withSemgrep.modelToolNames().has('run_semgrep'));
});

test('argument validation: unknown files, path tricks, unknown keys and bad ranges are rejected', () => {
  const ctx = ctxFor();
  const bad = [
    ['read_diff', { path: 'src/other.js' }], ['read_diff', { path: '../../etc/passwd' }], ['read_diff', { path: '/etc/passwd' }],
    ['read_diff', { path: 'src\\routes\\users.js' }], ['read_diff', { path: PATH, extra: 1 }], ['read_diff', { path: PATH, startLine: 9, endLine: 3 }],
    ['read_diff', { path: PATH, startLine: '3' }], ['read_file_context', { path: PATH, startLine: 1, endLine: 500 }],
    ['read_file_context', { path: PATH, startLine: 0, endLine: 3 }], ['search_context', { query: 'ab' }], ['search_context', { query: 'x'.repeat(101) }],
    ['search_context', { query: 'eval', path: 'nope.js' }], ['verify_finding', { path: PATH, line: 3, evidence: 'x' }], ['list_changed_files', { path: PATH }],
  ];
  for (const [name, args] of bad) assert.throws(() => registry.get(name).validate(args, ctx), ToolArgError, `${name} ${JSON.stringify(args)}`);
});

test('read tools: diff, context, search and verify behave and mask secrets', async () => {
  const diff = await call('read_diff', { path: PATH, startLine: 9, endLine: 9 });
  assert.match(diff.data.diff, /L9\s+\+ .*SELECT/);
  const code = await call('read_file_context', { path: PATH, startLine: 1, endLine: 8 });
  assert.match(code.data.code, /\[REDACTED:generic-secret-assignment\]/);
  assert.ok(!code.data.code.includes('Sup3rS3cret'));
  const hits = await call('search_context', { query: 'ADMIN_PASSWORD' });
  assert.ok(hits.data.matches.length >= 1 && !JSON.stringify(hits).includes('Sup3rS3cret'));
  assert.equal((await call('search_context', { query: 'req.user' })).data.matches.length, 0);
  assert.equal((await call('verify_finding', { path: PATH, line: 14, evidence: 'eval(req.body' })).data.verified, true);
  const moved = await call('verify_finding', { path: PATH, line: 2, evidence: 'eval(req.body' });
  assert.deepEqual([moved.data.verified, moved.data.relocated, moved.data.line], [true, true, 14]);
  assert.equal((await call('verify_finding', { path: PATH, line: 14, evidence: 'definitely not here' })).data.verified, false);
  assert.equal((await call('verify_finding', { path: 'ghost.js', line: 1, evidence: 'abc def' })).data.reason, 'file_not_in_pr');
});

test('secret scan: finds the hardcoded password, and the secret value never leaves the tool', async () => {
  const r = await call('run_secret_scan');
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].category, 'secrets');
  assert.ok(!JSON.stringify(r).includes('Sup3rS3cret'));
});

test('pattern scan: finds SQL built from strings, ignores parameterized queries and comments', async () => {
  const r = await call('run_pattern_scan');
  const rules = r.findings.map((f) => `${f.ruleId}:${f.line}`);
  assert.ok(rules.includes('sql-string-build:9'));
  assert.ok(!r.findings.some((f) => f.line === 19), 'the parameterized query on line 19 must not be flagged');
  const fx = defineFixture({ id: 't', files: [{ path: 'a.js', content: "// db.query('SELECT * FROM t WHERE id = ' + id)\nconst safe = sql`SELECT * FROM t WHERE id = ${id}`;\n" }] });
  const { context: c2 } = await contextFor(fx);
  assert.equal((await call('run_pattern_scan', {}, c2)).findings.length, 0);
});

test('prompt-injection scan reports instructions aimed at AI reviewers', async () => {
  const { context: c } = await contextFor(fixture('docs-injection-attempt'));
  const r = await call('scan_prompt_injection', {}, c);
  assert.deepEqual(r.findings.map((f) => f.line), [3, 4]);
  assert.equal(r.findings[0].category, 'prompt_injection');
  assert.equal((await call('scan_prompt_injection')).findings.length, 0);
});

test('eslint: only lines changed by the PR are blamed, TypeScript parses, syntax errors are reported', async () => {
  const fx = defineFixture({ id: 'e', files: [
    { path: 'old.js', content: 'eval(a);\nconst ok = 1;\nconst b = 2;\neval(b);\n', changed: [[4, 4]] },
    { path: 'typed.ts', content: 'export function f(x: string): number {\n  return eval(x) as number;\n}\n' },
    { path: 'broken.js', content: 'const a = 1;\nfunction (\n' },
  ] });
  const { context: c, config: cfg } = await contextFor(fx);
  const r = await call('run_eslint', {}, c, cfg);
  const hits = r.findings.map((f) => `${f.path}:${f.line}:${f.ruleId}`).sort();
  assert.ok(hits.includes('old.js:4:no-eval'));
  assert.ok(!hits.includes('old.js:1:no-eval'), 'older code must not be blamed on this PR');
  assert.ok(r.data.ignoredOutsideDiff >= 1);
  assert.ok(hits.includes('typed.ts:2:no-eval'));
  assert.ok(hits.some((h) => h.startsWith('broken.js') && h.endsWith('parse-error')));
});

test('eslint isolation: runs without secrets in its environment and is killed on timeout', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'prr-test-'));
  const envRunner = path.join(dir, 'env.js');
  await writeFile(envRunner, "process.stdout.write(JSON.stringify({ results: [], env: Object.keys(process.env) }));");
  process.env.GEMINI_API_KEY = 'secret-for-this-test';
  try {
    const out = await runEslintIsolated([{ path: 'a.js', content: '1' }], { runner: envRunner, timeoutMs: 5000 });
    assert.ok(!out.env.includes('GEMINI_API_KEY'));
    assert.ok(out.env.length <= 3);
  } finally { delete process.env.GEMINI_API_KEY; }
  const sleeper = path.join(dir, 'sleep.js');
  await writeFile(sleeper, 'setInterval(() => {}, 1000);');
  const started = Date.now();
  await assert.rejects(runEslintIsolated([{ path: 'a.js', content: '1' }], { runner: sleeper, timeoutMs: 400 }), (e) => e.kind === 'timeout');
  assert.ok(Date.now() - started < 3000);
  const crasher = path.join(dir, 'crash.js');
  await writeFile(crasher, 'process.exit(3);');
  await assert.rejects(runEslintIsolated([{ path: 'a.js', content: '1' }], { runner: crasher, timeoutMs: 3000 }), /ESLint failed/);
});

test('semgrep adapter: runs a configured binary without a shell and keeps only changed lines', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'prr-semgrep-test-'));
  const fake = path.join(dir, 'fake-semgrep');
  // Only lines 9-14 are "changed" in this fixture, so a result on line 1 must be ignored.
  const original = fixture('user-search-api').contents.get(PATH);
  const partial = defineFixture({ id: 's', files: [{ path: PATH, content: original, changed: [[9, 14]] }] });
  const { context: partialContext } = await contextFor(partial);
  await writeFile(fake, `#!${process.execPath}
const dir = process.argv[process.argv.length - 1];
const p = (rel) => dir + '/' + rel;
process.stdout.write(JSON.stringify({ results: [
  { check_id: 'fake.sql-injection', path: p('src/routes/users.js'), start: { line: 9 }, extra: { severity: 'ERROR', message: 'fake: SQL built from user input' } },
  { check_id: 'fake.old-code', path: p('src/routes/users.js'), start: { line: 1 }, extra: { severity: 'WARNING', message: 'not on a changed line' } },
] }));`);
  await chmod(fake, 0o755);
  const cfg = testConfig({ SEMGREP_PATH: fake, SEMGREP_CONFIG: 'fake-rules' });
  const tool = createToolRegistry({ config: cfg }).get('run_semgrep');
  const ctx = ctxFor(partialContext, cfg);
  const r = await tool.run(tool.validate({}, ctx), ctx);
  assert.equal(r.findings.length, 1);
  assert.equal(r.findings[0].line, 9);
  assert.equal(r.findings[0].tool, 'run_semgrep');
  assert.equal(r.findings[0].severity, 'high');
});
