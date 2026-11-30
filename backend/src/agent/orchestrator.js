// The agent orchestrator. This is the "brain stem" of the project, written in plain JavaScript.
//
//   queued -> ingesting -> baseline -> investigating -> synthesizing -> scoring -> done
//
// - baseline:      deterministic tools always run first (no AI needed).
// - investigating: the model may ask for tools, a few rounds at most. WE validate and run them.
// - synthesizing:  the model writes findings as JSON; we check every one against the real diff.
// - scoring:       a fixed formula turns the checked findings into a 0-100 score.
//
// The model never executes anything. It can only ask. Every limit below is enforced here in code.
import { LlmError } from '../integrations/llmErrors.js';
import { redact } from '../utils/logger.js';
import { ingest } from '../services/ingest.js';
import { buildFindings, LLM_FINDINGS_SCHEMA, parseLlmFindings } from './findings.js';
import { SYSTEM_PROMPT, SYNTHESIS_INSTRUCTION, buildInvestigationPrompt } from './prompts.js';
import { computeRisk } from './riskScore.js';
import { ToolArgError } from './tools/toolUtils.js';

const TRANSITIONS = {
  queued: ['ingesting', 'failed'],
  ingesting: ['baseline', 'failed'],
  baseline: ['investigating', 'scoring', 'failed'],
  investigating: ['synthesizing', 'scoring', 'failed'],
  synthesizing: ['scoring', 'failed'],
  scoring: ['done', 'failed'],
  done: [],
  failed: [],
};

export class StateMachine {
  constructor() { this.state = 'queued'; }
  go(next) {
    if (!TRANSITIONS[this.state].includes(next)) throw new Error(`Illegal state change: ${this.state} -> ${next}`);
    this.state = next;
  }
}

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out after ${ms} ms`), { timedOut: true })), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function shortJson(value, max) {
  const text = JSON.stringify(value ?? null);
  return text.length <= max ? value ?? null : { truncated: true, preview: text.slice(0, max) };
}

export function createOrchestrator({ config, store, registry, logger }) {
  // Text from outside (SDK errors, tool errors) is scrubbed of secrets before it is stored or returned.
  const clean = (text, max = 300) => redact(String(text), config.secrets).slice(0, max);

  async function run({ analysisId, source, ref, provider, mode = 'live', llmSkippedReason = null, llmModel = null, eslintRunner }) {
    const sm = new StateMachine();
    const deadline = Date.now() + config.agent.analysisTimeoutMs;
    const remaining = () => Math.max(1, deadline - Date.now());
    let stepSeq = 0;
    let toolSeq = 0;
    const toolFindings = [];
    const toolsByPath = new Map();
    const notes = { stopReason: 'model_finished', toolCalls: 0, policyViolations: 0, baselineErrors: [], llmError: null };
    let context = null;

    const recordStep = (kind, name, status, detail, durationMs) =>
      store.insertStep({ analysisId, seq: ++stepSeq, kind, name, status, detail, durationMs });
    const enter = async (state) => {
      sm.go(state);
      await recordStep('state', state, 'ok');
      await store.updateAnalysis(analysisId, { currentStep: state });
    };

    // Run one tool: check allowlist, validate arguments, apply a timeout, record everything.
    async function executeTool(name, rawArgs, { origin, iteration }) {
      const started = Date.now();
      const base = { analysisId, seq: ++toolSeq, iteration, toolName: String(name).slice(0, 80), origin };
      const reject = async (reason, message) => {
        await store.insertToolExecution({ ...base, args: shortJson(rawArgs, 1500), status: 'rejected', error: `${reason}: ${message}`, durationMs: 0 });
        return { status: 'rejected', reason, error: message };
      };
      const tool = registry.get(name);
      const allowed = origin === 'model' ? registry.modelToolNames().has(name) : Boolean(tool);
      if (!tool || !allowed) return reject('not_allowed', `"${String(name).slice(0, 60)}" is not an allowed tool`);

      const toolCtx = { files: context.files, config, getFileContent: context.getFileContent, completeness: context.completeness, eslintRunner };
      let args;
      try { args = tool.validate(rawArgs, toolCtx); } catch (err) {
        if (err instanceof ToolArgError) return reject('invalid_arguments', err.message);
        throw err;
      }
      try {
        const timeoutMs = Math.min(config.agent.toolTimeoutMs, remaining());
        const result = await withTimeout(tool.run(args, toolCtx), timeoutMs, name);
        if (result.findings?.length) toolFindings.push(...result.findings);
        if (origin === 'model' && args.path) {
          if (!toolsByPath.has(args.path)) toolsByPath.set(args.path, new Set());
          toolsByPath.get(args.path).add(name);
        }
        await store.insertToolExecution({ ...base, args, status: 'ok', resultSummary: result.summary, result: shortJson(result.data, 20000), durationMs: Date.now() - started });
        const text = `${result.summary}\n${JSON.stringify(result.data)}`.slice(0, 6000);
        return { status: 'ok', modelText: text };
      } catch (err) {
        const timedOut = err.timedOut || err.kind === 'timeout';
        await store.insertToolExecution({ ...base, args, status: timedOut ? 'timeout' : 'error', error: clean(err.message, 500), durationMs: Date.now() - started });
        return { status: timedOut ? 'timeout' : 'error', error: clean(err.message) };
      }
    }

    async function fail(code, message) {
      if (sm.state !== 'failed' && sm.state !== 'done') sm.go('failed');
      await recordStep('state', 'failed', 'error', { code, message });
      await store.updateAnalysis(analysisId, { status: 'failed', currentStep: 'failed', errorCode: code, errorMessage: clean(message, 500), finishedAt: new Date() });
      return { analysisId, status: 'failed' };
    }

    try {
      await store.updateAnalysis(analysisId, { status: 'running', startedAt: new Date() });

      // ---- 1. ingest -------------------------------------------------------------
      await enter('ingesting');
      try {
        context = await withTimeout(ingest(source, ref, config), Math.min(60000, remaining()), 'Fetching the pull request');
      } catch (err) {
        return await fail(err.code || (err.timedOut ? 'github_timeout' : 'ingest_failed'), err.message);
      }
      await store.updateAnalysis(analysisId, { incomplete: context.completeness.incomplete, incompleteReasons: context.completeness.reasons });

      // ---- 2. baseline: deterministic tools, no AI -------------------------------
      await enter('baseline');
      for (const name of registry.baselineTools()) {
        const r = await executeTool(name, {}, { origin: 'baseline', iteration: 0 });
        if (r.status !== 'ok') notes.baselineErrors.push(`${name}: ${r.error}`);
      }
      const baselineHits = toolFindings.map((f) => ({ path: f.path, line: f.line, severity: f.severity, title: f.title, tool: f.tool }));

      // ---- 3. investigate: the bounded tool-calling loop --------------------------
      let llmFindings = [];
      let aiOverview = null;
      let invalidModelFindings = 0;
      let llmUsed = false;
      let tokens = 0;
      let iterations = 0;
      const analyzable = [...context.files.values()].some((f) => f.patch);

      if (provider && analyzable) {
        await enter('investigating');
        const history = [{ role: 'user', text: buildInvestigationPrompt(context, baselineHits) }];
        let finished = false;
        while (iterations < config.agent.maxIterations) {
          if (Date.now() >= deadline) { notes.stopReason = 'analysis_timeout'; break; }
          if (tokens >= config.agent.maxTokens) { notes.stopReason = 'token_budget'; break; }
          iterations += 1;
          const started = Date.now();
          let step;
          try {
            const limit = Math.min(config.gemini.requestTimeoutMs, remaining());
            // The abort signal asks the provider to stop; withTimeout is the hard stop if it ignores us.
            step = await withTimeout(provider.runStep({
              systemPrompt: SYSTEM_PROMPT, history, toolDeclarations: registry.declarationsForModel(),
              signal: AbortSignal.timeout(limit),
            }), limit, 'AI request');
          } catch (err) {
            notes.llmError = { code: err.code || (err.timedOut ? 'llm_timeout' : 'llm_error'), message: clean(err.message) };
            notes.stopReason = 'llm_error';
            await recordStep('llm', `iteration ${iterations}`, 'error', notes.llmError, Date.now() - started);
            break;
          }
          llmUsed = true;
          tokens += step.usage?.totalTokens || 0;
          await recordStep('iteration', `iteration ${iterations}`, 'ok',
            { requestedTools: step.calls.map((c) => c.name), note: (step.text || '').slice(0, 400), tokens: step.usage?.totalTokens || 0 }, Date.now() - started);

          history.push({ role: 'model', calls: step.calls, text: step.text, raw: step.raw });
          if (step.calls.length === 0) { finished = true; break; }

          const results = [];
          for (const [i, call] of step.calls.entries()) {
            if (i >= config.agent.maxToolCallsPerIteration || notes.toolCalls >= config.agent.maxToolCallsTotal) {
              results.push({ name: call.name, response: { error: 'Tool call limit reached. Finish with what you know.' } });
              continue;
            }
            notes.toolCalls += 1;
            const r = await executeTool(call.name, call.args, { origin: 'model', iteration: iterations });
            if (r.reason === 'not_allowed') notes.policyViolations += 1;
            results.push({ name: call.name, id: call.id, response: r.status === 'ok' ? { result: r.modelText } : { error: r.error } });
          }
          history.push({ role: 'tool', results });
          if (notes.policyViolations >= config.agent.maxPolicyViolations) { notes.stopReason = 'policy_violations'; break; }
        }
        if (!finished && notes.stopReason === 'model_finished') notes.stopReason = 'max_iterations';

        // ---- 4. synthesize: the model writes findings, we check them -----------------
        const skipSynthesis = notes.llmError && ['llm_auth_error', 'llm_rate_limited'].includes(notes.llmError.code);
        if (!skipSynthesis && notes.stopReason !== 'policy_violations') {
          await enter('synthesizing');
          const started = Date.now();
          try {
            history.push({ role: 'user', text: SYNTHESIS_INSTRUCTION });
            const limit = Math.min(config.gemini.requestTimeoutMs * 2, remaining());
            const out = await withTimeout(provider.synthesize({
              systemPrompt: SYSTEM_PROMPT, history, schema: LLM_FINDINGS_SCHEMA, signal: AbortSignal.timeout(limit),
            }), limit, 'AI synthesis');
            llmUsed = true;
            tokens += out.usage?.totalTokens || 0;
            const parsed = parseLlmFindings(out.text);
            if (!parsed.ok) throw new LlmError('llm_bad_output', parsed.error);
            llmFindings = parsed.findings;
            invalidModelFindings = parsed.invalid;
            aiOverview = parsed.overview;
            await recordStep('llm', 'synthesis', 'ok', { findingsReturned: parsed.findings.length, invalid: parsed.invalid }, Date.now() - started);
          } catch (err) {
            notes.llmError = { code: err.code || (err.timedOut ? 'llm_timeout' : 'llm_error'), message: clean(err.message) };
            await recordStep('llm', 'synthesis', 'error', notes.llmError, Date.now() - started);
          }
        } else if (sm.state === 'investigating') {
          sm.go('scoring');
        }
      }

      // ---- 5. scoring -----------------------------------------------------------------
      if (sm.state !== 'scoring') sm.go('scoring');
      await recordStep('state', 'scoring', 'ok');
      await store.updateAnalysis(analysisId, { currentStep: 'scoring' });

      const { findings, rejected } = buildFindings({ toolFindings, llmFindings, context, toolsByPath });
      const risk = computeRisk(findings, { incomplete: context.completeness.incomplete });
      await store.insertFindings(analysisId, findings);

      const degraded = context.completeness.incomplete || notes.llmError || notes.baselineErrors.length > 0 ||
        ['analysis_timeout', 'policy_violations'].includes(notes.stopReason);
      const status = degraded ? 'partial' : 'completed';
      const skippedReason = provider ? (analyzable ? null : 'no_analyzable_files') : llmSkippedReason;
      const summary = buildSummary({ findings, risk, context, llmUsed, llmSkippedReason: skippedReason, notes, mode });

      sm.go('done');
      await recordStep('state', 'done', 'ok', { status });
      await store.updateAnalysis(analysisId, {
        status, currentStep: 'done', riskScore: risk.score, riskCategory: risk.category, riskBreakdown: risk.breakdown, summary,
        iterations, tokensUsed: tokens, llmUsed, llmModel: llmUsed || provider ? llmModel : null, llmSkippedReason: skippedReason,
        metadata: { ...notes, rejectedFindings: rejected, invalidModelFindings, aiOverview, skippedFiles: [...context.files.values()].filter((f) => f.skipReason).map((f) => ({ path: f.path, reason: f.skipReason })) },
        finishedAt: new Date(),
      });
      return { analysisId, status };
    } catch (err) {
      logger.error('analysis crashed', { analysisId, error: err });
      return fail('internal_error', 'Unexpected error while analyzing this pull request');
    }
  }

  return { run };
}

function buildSummary({ findings, risk, context, llmUsed, llmSkippedReason, notes, mode }) {
  const active = findings.filter((f) => f.verificationStatus !== 'false_positive');
  const sev = ['critical', 'high', 'medium', 'low', 'informational']
    .map((s) => [s, active.filter((f) => f.severity === s).length]).filter(([, n]) => n > 0).map(([s, n]) => `${n} ${s}`);
  const lines = [
    `Risk score ${risk.score}/100 (${risk.category}), a heuristic. ${active.length} finding(s)${sev.length ? `: ${sev.join(', ')}` : ''}.`,
    `${active.filter((f) => f.verificationStatus === 'confirmed').length} confirmed by tools, ${active.filter((f) => f.verificationStatus === 'likely').length} likely, ${active.filter((f) => f.verificationStatus === 'unverified').length} unverified.`,
  ];
  if (mode === 'demo') lines.push('DEMO: the AI steps were scripted, not produced by Gemini. The tools ran for real on the sample code.');
  else if (!llmUsed) lines.push(`AI review was not used (${llmSkippedReason || notes.llmError?.code || 'unavailable'}); results come from deterministic tools only.`);
  if (notes.llmError) lines.push(`The AI reviewer stopped early (${notes.llmError.code}). Findings from deterministic tools are still included.`);
  if (context.completeness.incomplete) lines.push(`INCOMPLETE ANALYSIS: ${context.completeness.reasons.join(' ')}`);
  return lines.join(' ');
}
