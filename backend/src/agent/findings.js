// Turns raw tool hits and raw model output into trustworthy findings.
// The key rule: nothing the model says is kept unless it can be tied to a real added line.
import { stableFindingKey } from '../utils/hash.js';
import { resolveAnchor } from '../utils/diff.js';
import { findSecrets, looksLikePlaceholder, maskSecrets } from './secrets.js';

export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'informational'];
export const CONFIDENCES = ['high', 'medium', 'low'];
export const CATEGORIES = ['injection', 'secrets', 'authn_authz', 'input_validation', 'error_handling', 'logic_bug',
  'null_handling', 'data_access', 'crypto', 'regression', 'prompt_injection', 'other'];
export const VERIFICATIONS = ['confirmed', 'likely', 'unverified', 'false_positive'];
export const SEVERITY_RANK = Object.fromEntries(SEVERITIES.map((s, i) => [s, i]));
const CONFIDENCE_RANK = { high: 0, medium: 1, low: 2 };
const MAX_FINDINGS = 50;
const MAX_LLM_FINDINGS = 15;

// The JSON shape we ask Gemini to produce at the synthesis step.
export const LLM_FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    overview: { type: 'string', description: 'Two or three sentences summarising the risk. Mention only what the findings support.' },
    findings: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          severity: { type: 'string', enum: SEVERITIES },
          confidence: { type: 'string', enum: CONFIDENCES },
          category: { type: 'string', enum: CATEGORIES },
          path: { type: 'string' },
          line: { type: 'integer' },
          evidence: { type: 'string', description: 'Exact code copied from the added line you are talking about' },
          explanation: { type: 'string' },
          impact: { type: 'string' },
          recommendation: { type: 'string' },
          suggestedFix: { type: 'string' },
          reasoningSummary: { type: 'string' },
        },
        required: ['title', 'severity', 'confidence', 'category', 'path', 'line', 'evidence', 'explanation', 'impact', 'recommendation'],
      },
    },
  },
  required: ['findings'],
};

const text = (v, max) => typeof v === 'string' && v.trim().length > 0 && v.length <= max;

export function validateLlmFinding(raw) {
  if (!raw || typeof raw !== 'object') return { ok: false, error: 'not an object' };
  const problems = [];
  if (!text(raw.title, 160)) problems.push('title');
  if (!SEVERITIES.includes(raw.severity)) problems.push('severity');
  if (!CONFIDENCES.includes(raw.confidence)) problems.push('confidence');
  if (!CATEGORIES.includes(raw.category)) problems.push('category');
  if (!text(raw.path, 500)) problems.push('path');
  if (!Number.isInteger(raw.line) || raw.line < 1) problems.push('line');
  if (!text(raw.evidence, 300) || raw.evidence.trim().length < 3) problems.push('evidence');
  if (!text(raw.explanation, 1500)) problems.push('explanation');
  if (!text(raw.impact, 800)) problems.push('impact');
  if (!text(raw.recommendation, 1000)) problems.push('recommendation');
  if (raw.suggestedFix !== undefined && raw.suggestedFix !== null && !text(raw.suggestedFix, 2000)) problems.push('suggestedFix');
  if (problems.length) return { ok: false, error: `invalid fields: ${problems.join(', ')}` };
  return {
    ok: true,
    value: {
      title: raw.title.trim(), severity: raw.severity, confidence: raw.confidence, category: raw.category, path: raw.path.trim(),
      line: raw.line, evidence: raw.evidence, explanation: raw.explanation.trim(), impact: raw.impact.trim(),
      recommendation: raw.recommendation.trim(), suggestedFix: raw.suggestedFix ? raw.suggestedFix.trim() : null,
      reasoningSummary: text(raw.reasoningSummary, 800) ? raw.reasoningSummary.trim() : null,
    },
  };
}

// Parse the model's JSON text. Invalid items are counted and dropped one by one.
export function parseLlmFindings(rawText) {
  const cleaned = String(rawText || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  let data;
  try { data = JSON.parse(cleaned); } catch { return { ok: false, error: 'The model did not return valid JSON', findings: [], invalid: 0, overview: null }; }
  const list = Array.isArray(data) ? data : data?.findings;
  if (!Array.isArray(list)) return { ok: false, error: 'JSON has no "findings" array', findings: [], invalid: 0, overview: null };
  const findings = [];
  let invalid = 0;
  for (const item of list.slice(0, MAX_LLM_FINDINGS)) {
    const v = validateLlmFinding(item);
    if (v.ok) findings.push(v.value); else invalid += 1;
  }
  const overview = text(data?.overview, 800) ? data.overview.trim() : null;
  return { ok: true, findings, invalid, overview };
}

// A deterministic check that can contradict the model. Returns a reason, or null.
function contradiction(finding, originalLine) {
  const claimsSecret = finding.category === 'secrets' || /secret|credential|api key|password|token/i.test(finding.title);
  if (claimsSecret && findSecrets(originalLine).length === 0 && looksLikePlaceholder(originalLine)) {
    return 'The value on this line looks like a placeholder or example, not a real credential.';
  }
  return null;
}

function mergeInto(existing, other) {
  const alreadyHasModelText = existing.source.includes('llm'); // the first model explanation wins
  if (SEVERITY_RANK[other.severity] < SEVERITY_RANK[existing.severity]) existing.severity = other.severity;
  if (CONFIDENCE_RANK[other.confidence] < CONFIDENCE_RANK[existing.confidence]) existing.confidence = other.confidence;
  const seen = new Set(existing.evidence.map((e) => JSON.stringify(e)));
  for (const e of other.evidence) if (!seen.has(JSON.stringify(e))) existing.evidence.push(e);
  existing.tools = [...new Set([...existing.tools, ...other.tools])];
  if (existing.source !== other.source) existing.source = 'tool+llm';
  const llm = other.source === 'llm' ? other : null; // prefer the model's richer explanation when it agrees with a tool
  if (llm && !alreadyHasModelText) {
    existing.explanation = llm.explanation;
    existing.impact = llm.impact;
    existing.recommendation = llm.recommendation;
    existing.suggestedFix = llm.suggestedFix || existing.suggestedFix;
    existing.reasoningSummary = `${llm.reasoningSummary || 'Reported by the AI reviewer.'} A deterministic tool flagged the same line.`;
  }
  const order = ['false_positive', 'unverified', 'likely', 'confirmed'];
  if (order.indexOf(other.verificationStatus) > order.indexOf(existing.verificationStatus)) existing.verificationStatus = other.verificationStatus;
}

// toolFindings: from scanners. llmFindings: validated model output.
// toolsByPath: Map(path -> Set(tool names the agent used on that file)).
export function buildFindings({ toolFindings, llmFindings, context, toolsByPath = new Map() }) {
  const repo = context.repo.fullName;
  const byKey = new Map();
  const rejected = [];
  const add = (f) => { const cur = byKey.get(f.key); if (cur) mergeInto(cur, f); else byKey.set(f.key, f); };

  for (const t of toolFindings) {
    add({
      key: stableFindingKey({ repo, path: t.path, category: t.category, lineText: t.lineText }),
      title: t.title, severity: t.severity, confidence: t.confidence, category: t.category, path: t.path,
      lineStart: t.line, lineEnd: t.line,
      evidence: [
        { type: 'diff', path: t.path, line: t.line, text: t.lineText.trim() },
        { type: 'tool', tool: t.tool, ruleId: t.ruleId, path: t.path, line: t.line, message: t.title },
      ],
      explanation: t.explanation, impact: t.impact, recommendation: t.recommendation, suggestedFix: t.suggestedFix,
      verificationStatus: 'confirmed', source: 'tool', tools: [t.tool],
      reasoningSummary: `Reported by ${t.tool} (rule ${t.ruleId}) on a line added in this pull request.`,
    });
  }

  for (const l of llmFindings) {
    const file = context.files.get(l.path);
    if (!file || !file.patch) { rejected.push({ reason: 'unknown_file', title: l.title, path: l.path }); continue; }
    const anchor = resolveAnchor({ evidence: l.evidence, line: l.line }, file.added);
    if (!anchor) { rejected.push({ reason: 'evidence_not_in_diff', title: l.title, path: l.path }); continue; }
    const original = file.added.get(anchor.line);
    const lineText = maskSecrets(original);
    const why = contradiction(l, original);
    const inspected = (toolsByPath.get(l.path)?.size || 0) > 0;
    const verificationStatus = why ? 'false_positive' : inspected && l.confidence !== 'low' ? 'likely' : 'unverified';
    // The model cannot award itself a high severity: it needs high confidence AND an inspected file.
    let severity = l.severity;
    if (severity === 'critical') severity = 'high';
    if (severity === 'high' && !(l.confidence === 'high' && verificationStatus === 'likely')) severity = 'medium';
    add({
      key: stableFindingKey({ repo, path: l.path, category: l.category, lineText }),
      title: l.title, severity, confidence: l.confidence, category: l.category, path: l.path,
      lineStart: anchor.line, lineEnd: anchor.line,
      evidence: [{ type: 'diff', path: l.path, line: anchor.line, text: lineText.trim() }],
      explanation: l.explanation, impact: l.impact, recommendation: l.recommendation, suggestedFix: l.suggestedFix,
      verificationStatus, source: 'llm', tools: [...(toolsByPath.get(l.path) || [])],
      reasoningSummary: why || l.reasoningSummary ||
        (inspected ? 'Reported by the AI reviewer after it inspected this file with tools.' : 'Reported by the AI reviewer without extra inspection of this file.'),
    });
  }

  const findings = [...byKey.values()]
    .sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || a.path.localeCompare(b.path) || a.lineStart - b.lineStart)
    .slice(0, MAX_FINDINGS);
  return { findings, rejected };
}
