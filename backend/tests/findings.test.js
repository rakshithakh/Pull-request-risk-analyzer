import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildFindings, parseLlmFindings, validateLlmFinding } from '../src/agent/findings.js';
import { createToolRegistry } from '../src/agent/tools/index.js';
import { defineFixture, lineOf } from '../src/demo/fixtureSource.js';
import { contextFor, fixture } from './helpers.js';

const fx = fixture('user-search-api');
const { config, context } = await contextFor(fx);
const content = fx.contents.get('src/routes/users.js');
const PATH = 'src/routes/users.js';
const sqlLine = lineOf(content, 'SELECT id, name');
const idorLine = lineOf(content, "'SELECT * FROM profiles");

const llm = (o = {}) => ({
  title: 'Something', severity: 'medium', confidence: 'medium', category: 'logic_bug', path: PATH, line: idorLine,
  evidence: 'WHERE user_id = $1', explanation: 'because', impact: 'bad', recommendation: 'fix it', suggestedFix: null, reasoningSummary: null, ...o,
});

async function toolFindings() {
  const registry = createToolRegistry({ config });
  const ctx = { files: context.files, config, getFileContent: context.getFileContent, completeness: context.completeness };
  const out = [];
  for (const n of ['run_secret_scan', 'run_pattern_scan', 'run_eslint']) out.push(...(await registry.get(n).run({}, ctx)).findings);
  return out;
}

test('tool findings become confirmed findings with diff + tool evidence and stable IDs', async () => {
  const { findings } = buildFindings({ toolFindings: await toolFindings(), llmFindings: [], context });
  assert.ok(findings.length >= 3);
  for (const f of findings) {
    assert.equal(f.verificationStatus, 'confirmed');
    assert.equal(f.source, 'tool');
    assert.ok(f.evidence.some((e) => e.type === 'diff') && f.evidence.some((e) => e.type === 'tool'));
    assert.match(f.key, /^F-[0-9a-f]{10}$/);
  }
  const again = buildFindings({ toolFindings: await toolFindings(), llmFindings: [], context }).findings;
  assert.deepEqual(findings.map((f) => f.key), again.map((f) => f.key));
  assert.ok(!JSON.stringify(findings).includes('Sup3rS3cret'), 'secret values must be masked in findings');
});

test('model findings need real evidence: quote must be on an added line', async () => {
  // Only lines 3-4 are added here; line 1 and 2 are unchanged context.
  const partial = defineFixture({ id: 'p', files: [{ path: 'src/routes/users.js', content: "import express from 'express';\nconst router = express.Router();\nrouter.get('/x', handler);\nconst y = risky(req.body);\nexport default router;\n", changed: [[3, 4]] }] });
  const { context: ctx2 } = await contextFor(partial);
  const { findings, rejected } = buildFindings({ toolFindings: [], context: ctx2, llmFindings: [
    llm({ title: 'good', line: 4, evidence: 'risky(req.body)' }),
    llm({ title: 'made up code', line: 4, evidence: 'this code does not exist anywhere' }),
    llm({ title: 'unknown file', path: 'src/ghost.js' }),
    llm({ title: 'context line, not added', evidence: "import express from 'express'", line: 1 }),
  ] });
  assert.deepEqual(findings.map((f) => f.title), ['good']);
  assert.deepEqual(rejected.map((r) => r.reason).sort(), ['evidence_not_in_diff', 'evidence_not_in_diff', 'unknown_file']);
});

test('a wrong line number is corrected when the quote is unique', () => {
  const { findings } = buildFindings({ toolFindings: [], context, llmFindings: [llm({ line: 2 })] });
  assert.equal(findings[0].lineStart, idorLine);
});

test('verification status: confirmed only by tools; model findings are likely only after inspection', () => {
  const none = buildFindings({ toolFindings: [], context, llmFindings: [llm()] }).findings[0];
  assert.equal(none.verificationStatus, 'unverified');
  const inspected = buildFindings({ toolFindings: [], context, llmFindings: [llm()], toolsByPath: new Map([[PATH, new Set(['read_file_context'])]]) }).findings[0];
  assert.equal(inspected.verificationStatus, 'likely');
  assert.deepEqual(inspected.tools, ['read_file_context']);
  const lowConf = buildFindings({ toolFindings: [], context, llmFindings: [llm({ confidence: 'low' })], toolsByPath: new Map([[PATH, new Set(['read_diff'])]]) }).findings[0];
  assert.equal(lowConf.verificationStatus, 'unverified');
});

test('the model cannot award itself high severity', () => {
  const inspected = new Map([[PATH, new Set(['read_diff'])]]);
  const sev = (o, tools) => buildFindings({ toolFindings: [], context, llmFindings: [llm(o)], toolsByPath: tools || new Map() }).findings[0].severity;
  assert.equal(sev({ severity: 'critical', confidence: 'high' }, inspected), 'high');
  assert.equal(sev({ severity: 'high', confidence: 'high' }, inspected), 'high');
  assert.equal(sev({ severity: 'high', confidence: 'high' }), 'medium'); // never inspected the file
  assert.equal(sev({ severity: 'high', confidence: 'medium' }, inspected), 'medium');
  assert.equal(sev({ severity: 'low', confidence: 'low' }, inspected), 'low');
});

test('duplicates are suppressed: a tool hit and a model finding on the same line become one', async () => {
  const tools = await toolFindings();
  const base = buildFindings({ toolFindings: tools, llmFindings: [], context }).findings;
  const merged = buildFindings({ toolFindings: tools, context, llmFindings: [
    llm({ title: 'SQL injection in search', category: 'injection', severity: 'high', confidence: 'high', line: sqlLine, evidence: `LIKE '%" + term`, explanation: 'richer explanation from the model' }),
    llm({ title: 'SQL injection in search (again)', category: 'injection', line: sqlLine, evidence: `LIKE '%" + term` }),
  ] }).findings;
  assert.equal(merged.length, base.length);
  const f = merged.find((x) => x.lineStart === sqlLine && x.category === 'injection');
  assert.equal(f.source, 'tool+llm');
  assert.equal(f.verificationStatus, 'confirmed');
  assert.equal(f.explanation, 'richer explanation from the model');
  assert.ok(f.tools.includes('run_pattern_scan'));
});

test('a deterministic check can mark a model finding as a false positive', async () => {
  const fx2 = defineFixture({ id: 'fp', files: [{ path: 'a.js', content: "const apiKey = 'your_api_key_here';\n" }] });
  const { context: c } = await contextFor(fx2);
  const r = buildFindings({ toolFindings: [], context: c, llmFindings: [llm({ path: 'a.js', line: 1, evidence: "apiKey = 'your_api_key_here'", category: 'secrets', title: 'Hardcoded API key' })] });
  assert.equal(r.findings[0].verificationStatus, 'false_positive');
});

test('LLM JSON parsing: fenced JSON ok, invalid items counted, garbage rejected, capped at 15', () => {
  const good = llm();
  const fenced = '```json\n' + JSON.stringify({ overview: 'o', findings: [good, { title: 'bad' }, { ...good, severity: 'catastrophic' }] }) + '\n```';
  const p = parseLlmFindings(fenced);
  assert.equal(p.ok, true);
  assert.deepEqual([p.findings.length, p.invalid, p.overview], [1, 2, 'o']);
  assert.equal(parseLlmFindings('I think there are no bugs').ok, false);
  assert.equal(parseLlmFindings('{"results": []}').ok, false);
  assert.equal(parseLlmFindings(JSON.stringify({ findings: Array.from({ length: 30 }, () => good) })).findings.length, 15);
  assert.equal(validateLlmFinding({ ...good, line: 0 }).ok, false);
  assert.equal(validateLlmFinding({ ...good, evidence: 'ab' }).ok, false);
});
