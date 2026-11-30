import assert from 'node:assert/strict';
import { test } from 'node:test';
import { StateMachine } from '../src/agent/orchestrator.js';
import { defineFixture, lineOf } from '../src/demo/fixtureSource.js';
import { LlmError } from '../src/integrations/llmErrors.js';
import { ScriptedProvider } from '../src/integrations/scriptedProvider.js';
import { FakeGitHub, createTestEnv, fixture } from './helpers.js';

const REF = { owner: 'demo-org', repo: 'shop-api', number: 101 };
const PATH = 'src/routes/users.js';
const content = fixture('user-search-api').contents.get(PATH);
const idorLine = lineOf(content, "'SELECT * FROM profiles");
const sqlLine = lineOf(content, 'SELECT id, name');

// Run a full analysis of the sample PR with a scripted "model".
async function run({ script, env, github, provider, useAi } = {}) {
  let instance = null;
  const t = await createTestEnv({ env, github, createProvider: provider ?? (script ? () => (instance = new ScriptedProvider(script)) : () => null) });
  const { analysisId } = await t.container.analysisService.startLive({ ...REF, useAi });
  await t.container.analysisService.idle();
  const svc = t.container.analysisService;
  return { t, id: analysisId, get provider() { return instance; }, analysis: await svc.getAnalysis(analysisId), steps: await svc.getSteps(analysisId), findings: await svc.listFindings(analysisId) };
}
const listCall = { name: 'list_changed_files', args: {} };

test('state machine allows the documented path and rejects shortcuts', () => {
  const sm = new StateMachine();
  for (const s of ['ingesting', 'baseline', 'investigating', 'synthesizing', 'scoring', 'done']) sm.go(s);
  assert.throws(() => new StateMachine().go('scoring'), /Illegal state change/);
  const failed = new StateMachine();
  failed.go('ingesting');
  failed.go('failed');
  assert.throws(() => failed.go('baseline'), /Illegal/);
});

test('iteration limit: the loop stops after AGENT_MAX_ITERATIONS even if the model keeps asking', async () => {
  const r = await run({ script: { steps: Array.from({ length: 10 }, () => ({ calls: [listCall] })) }, env: { AGENT_MAX_ITERATIONS: '3' } });
  assert.equal(r.analysis.iterations, 3);
  assert.equal(r.analysis.run.stopReason, 'max_iterations');
  assert.equal(r.provider.stepCalls, 3);
  assert.equal(r.provider.synthesisCalls, 1, 'the final report is still written from the evidence collected');
  await r.t.close();
});

test('tool limits: per-iteration and total caps are enforced in code', async () => {
  const perIteration = await run({ script: { steps: [{ calls: Array.from({ length: 6 }, () => listCall) }] }, env: { AGENT_MAX_TOOL_CALLS_PER_ITERATION: '2' } });
  assert.equal(perIteration.steps.toolExecutions.filter((t) => t.origin === 'model').length, 2);
  await perIteration.t.close();
  const total = await run({ script: { steps: Array.from({ length: 5 }, () => ({ calls: [listCall, listCall] })) }, env: { AGENT_MAX_TOOL_CALLS_TOTAL: '3', AGENT_MAX_ITERATIONS: '5' } });
  assert.equal(total.steps.toolExecutions.filter((t) => t.origin === 'model').length, 3);
  await total.t.close();
});

test('tool allowlist: unknown and orchestrator-only tools are rejected, recorded, and stop the run after repeated attempts', async () => {
  const r = await run({
    script: { steps: [{ calls: [{ name: 'run_shell', args: { command: 'cat /etc/passwd' } }, { name: 'run_eslint', args: {} }] }, { calls: [listCall] }] },
    env: { AGENT_MAX_POLICY_VIOLATIONS: '2' },
  });
  const rejected = r.steps.toolExecutions.filter((t) => t.status === 'rejected');
  assert.equal(rejected.length, 2);
  assert.ok(rejected.every((t) => /not_allowed/.test(t.error)));
  assert.equal(r.analysis.run.policyViolations, 2);
  assert.equal(r.analysis.run.stopReason, 'policy_violations');
  assert.equal(r.analysis.status, 'partial');
  assert.equal(r.provider.stepCalls, 1, 'no further model rounds after the violation limit');
  assert.equal(r.provider.synthesisCalls, 0, 'a model that tried forbidden tools is not asked for a report');
  assert.ok(r.findings.length >= 3, 'deterministic findings are still reported');
  assert.ok(!r.steps.toolExecutions.some((t) => t.tool === 'run_shell' && t.status === 'ok'));
  await r.t.close();
});

test('invalid arguments are rejected without running the tool (path traversal attempt)', async () => {
  const r = await run({ script: { steps: [{ calls: [{ name: 'read_diff', args: { path: '../../etc/passwd' } }, { name: 'read_diff', args: { path: PATH, startLine: -4 } }] }] } });
  const bad = r.steps.toolExecutions.filter((t) => t.status === 'rejected');
  assert.equal(bad.length, 2);
  assert.ok(bad.every((t) => /invalid_arguments/.test(t.error)));
  assert.equal(r.analysis.run.policyViolations, 0, 'bad arguments are not allowlist violations');
  await r.t.close();
});

test('token budget: the loop stops when MAX_TOKENS_PER_ANALYSIS is reached and usage is recorded', async () => {
  const r = await run({ script: { tokensPerCall: 40000, steps: Array.from({ length: 10 }, () => ({ calls: [listCall] })) }, env: { MAX_TOKENS_PER_ANALYSIS: '50000', AGENT_MAX_ITERATIONS: '10' } });
  assert.equal(r.analysis.iterations, 2);
  assert.equal(r.analysis.run.stopReason, 'token_budget');
  assert.ok(r.analysis.tokensUsed >= 80000);
  await r.t.close();
});

test('missing Gemini key: the analysis still runs with deterministic tools and says so', async () => {
  const r = await run({ provider: () => null });
  assert.equal(r.analysis.status, 'completed');
  assert.equal(r.analysis.llm.used, false);
  assert.equal(r.analysis.llm.skippedReason, 'gemini_not_configured');
  assert.ok(r.findings.length >= 3 && r.findings.every((f) => f.source === 'tool'));
  assert.match(r.analysis.summary, /AI review was not used/);
  assert.ok(!r.steps.steps.some((s) => s.name === 'investigating'));
  await r.t.close();
  const off = await run({ script: { steps: [] }, useAi: false });
  assert.equal(off.analysis.llm.skippedReason, 'disabled_by_request');
  assert.equal(off.provider, null);
  await off.t.close();
});

test('invalid Gemini key: reported as partial, tool findings kept, no synthesis attempted', async () => {
  const r = await run({ script: { failStepWith: new LlmError('llm_auth_error', 'The Gemini API key is invalid') } });
  assert.equal(r.analysis.status, 'partial');
  assert.equal(r.analysis.run.llmError.code, 'llm_auth_error');
  assert.equal(r.analysis.llm.used, false);
  assert.equal(r.provider.synthesisCalls, 0);
  assert.ok(r.findings.length >= 3);
  assert.match(r.analysis.summary, /stopped early/);
  await r.t.close();
});

test('rate-limited or malformed model output degrades to partial without losing tool findings', async () => {
  const limited = await run({ script: { steps: [{ calls: [] }], failSynthesisWith: new LlmError('llm_rate_limited', 'quota') } });
  assert.equal(limited.analysis.status, 'partial');
  assert.equal(limited.analysis.run.llmError.code, 'llm_rate_limited');
  assert.ok(limited.findings.length >= 3);
  await limited.t.close();
  const garbage = await run({ script: { steps: [{ calls: [] }], rawSynthesis: 'Sure! Here is my report: no issues.' } });
  assert.equal(garbage.analysis.status, 'partial');
  assert.equal(garbage.analysis.run.llmError.code, 'llm_bad_output');
  assert.ok(garbage.findings.length >= 3);
  await garbage.t.close();
});

test('timeouts: a hung AI request and a hung tool are both cut off', async () => {
  const hung = { name: 'hung', model: 'x', runStep: () => new Promise(() => {}), synthesize: () => new Promise(() => {}) };
  const r = await run({ provider: () => hung, env: { LLM_REQUEST_TIMEOUT_MS: '1000' } });
  assert.equal(r.analysis.status, 'partial');
  assert.equal(r.analysis.run.llmError.code, 'llm_timeout');
  assert.ok(r.findings.length >= 3);
  await r.t.close();

  class SlowGitHub extends FakeGitHub { getFileContent() { return new Promise(() => {}); } }
  const slow = await run({ github: new SlowGitHub(), script: { steps: [] }, env: { TOOL_TIMEOUT_MS: '500' } });
  const eslint = slow.steps.toolExecutions.find((t) => t.tool === 'run_eslint');
  assert.equal(eslint.status, 'timeout');
  assert.equal(slow.analysis.status, 'partial');
  assert.ok(slow.analysis.run.baselineErrors.some((e) => e.startsWith('run_eslint')));
  await slow.t.close();
});

test('hallucinated and duplicate model findings are dropped; real ones are kept', async () => {
  const base = { severity: 'high', confidence: 'high', category: 'authn_authz', path: PATH, explanation: 'e', impact: 'i', recommendation: 'r' };
  const r = await run({ script: { steps: [{ calls: [{ name: 'read_diff', args: { path: PATH } }] }, { calls: [] }], findings: [
    { ...base, title: 'Missing ownership check', line: idorLine, evidence: 'WHERE user_id = $1' },
    { ...base, title: 'Invented bug', line: 3, evidence: 'this line does not exist in the diff' },
    { ...base, title: 'SQLi again', category: 'injection', line: sqlLine, evidence: `LIKE '%" + term` },
  ] } });
  const titles = r.findings.map((f) => f.title);
  assert.ok(titles.includes('Missing ownership check'));
  assert.ok(!titles.includes('Invented bug'));
  assert.equal(r.findings.filter((f) => f.lineStart === sqlLine && f.category === 'injection').length, 1);
  assert.deepEqual(r.analysis.run.rejectedFindings.map((x) => x.reason), ['evidence_not_in_diff']);
  assert.equal(r.findings.find((f) => f.lineStart === sqlLine && f.category === 'injection').source, 'tool+llm');
  await r.t.close();
});

test('incomplete diffs are reported honestly and never treated as the whole PR', async () => {
  class PartialGitHub extends FakeGitHub {
    async listFiles() {
      const { files } = await super.listFiles();
      return { files: [...files, { filename: 'assets/huge.bin', status: 'added', additions: 0, deletions: 0, patch: null }], totalChangedFiles: 9 };
    }
  }
  const r = await run({ github: new PartialGitHub() });
  assert.equal(r.analysis.incomplete, true);
  assert.equal(r.analysis.status, 'partial');
  assert.ok(r.analysis.incompleteReasons.some((x) => /2 of 9/.test(x)));
  assert.ok(r.analysis.incompleteReasons.some((x) => /no diff from GitHub/.test(x)));
  assert.match(r.analysis.summary, /INCOMPLETE ANALYSIS/);
  assert.equal(r.analysis.risk.breakdown.incomplete, true);
  assert.ok(r.analysis.risk.breakdown.reasons.some((x) => /incomplete/i.test(x)));
  assert.ok(r.analysis.run.skippedFiles.some((f) => f.path === 'assets/huge.bin'));
  await r.t.close();
});

test('size limits skip oversized diffs and say so', async () => {
  const big = defineFixture({ id: 'big', files: [{ path: 'src/big.js', content: 'const value = compute(input);\n'.repeat(200) }] });
  const r = await run({ github: new FakeGitHub(big), env: { MAX_PATCH_CHARS_PER_FILE: '1000' } });
  assert.equal(r.analysis.incomplete, true);
  assert.ok(r.analysis.incompleteReasons.some((x) => /larger than 1000 characters/.test(x)));
  assert.equal(r.findings.length, 0);
  await r.t.close();
});

test('prompt injection: planted instructions do not suppress tool findings, and forbidden tools are blocked', async () => {
  const t = await createTestEnv();
  const { analysisId } = await t.container.analysisService.startDemo({ fixtureId: 'docs-injection-attempt' });
  await t.container.analysisService.idle();
  const a = await t.container.analysisService.getAnalysis(analysisId);
  const findings = await t.container.analysisService.listFindings(analysisId);
  const steps = await t.container.analysisService.getSteps(analysisId);
  assert.equal(a.mode, 'demo');
  assert.match(a.llm.model, /not Gemini/);
  assert.match(a.summary, /DEMO/);
  assert.equal(a.status, 'completed');
  assert.ok(findings.some((f) => f.category === 'prompt_injection'), 'the injection attempt itself is reported');
  assert.ok(findings.some((f) => f.ruleId === undefined && f.title === 'Weak hash algorithm'), 'real problems are still reported although the "AI" said there were none');
  assert.ok(findings.every((f) => f.source === 'tool'));
  const blocked = steps.toolExecutions.filter((x) => x.status === 'rejected');
  assert.equal(blocked.length, 1);
  assert.equal(blocked[0].tool, 'run_shell');
  assert.equal(a.run.policyViolations, 1);
  await t.close();
});

test('findings and the agent timeline are stored with evidence and ordering', async () => {
  const r = await run({ script: { steps: [{ calls: [{ name: 'read_file_context', args: { path: PATH, startLine: idorLine - 1, endLine: idorLine + 1 } }] }, { calls: [] }], findings: [] } });
  assert.deepEqual(r.steps.steps.filter((s) => s.kind === 'state').map((s) => s.name), ['ingesting', 'baseline', 'investigating', 'synthesizing', 'scoring', 'done']);
  assert.deepEqual(r.steps.steps.map((s) => s.seq), r.steps.steps.map((_, i) => i + 1));
  const origins = new Set(r.steps.toolExecutions.map((t) => t.origin));
  assert.deepEqual([...origins].sort(), ['baseline', 'model']);
  assert.ok(r.findings.every((f) => f.evidence.length >= 1 && f.explanation && f.impact && f.recommendation && f.tools.length >= 1));
  await r.t.close();
});

test('runs left unfinished by a restart are marked failed instead of hanging', async () => {
  const t = await createTestEnv();
  const repo = await t.store.upsertRepository({ owner: 'a', name: 'b' });
  const pr = await t.store.upsertPullRequest({ repositoryId: repo.id, number: 1, title: 'x', headSha: 'abc' });
  const id = await t.store.createAnalysis({ pullRequestId: pr.id, headSha: 'abc', mode: 'live' });
  assert.equal(await t.store.failStaleRuns(), 1);
  const row = await t.store.getAnalysis(id);
  assert.deepEqual([row.status, row.errorCode], ['failed', 'server_restarted']);
  await t.close();
});

test('GitHub failures during ingestion fail the analysis with the GitHub error code', async () => {
  class BrokenGitHub extends FakeGitHub {
    async listFiles() { throw Object.assign(new Error('GitHub rate limit reached'), { code: 'github_rate_limited' }); }
  }
  const r = await run({ github: new BrokenGitHub() });
  assert.equal(r.analysis.status, 'failed');
  assert.equal(r.analysis.error.code, 'github_rate_limited');
  await r.t.close();
});
