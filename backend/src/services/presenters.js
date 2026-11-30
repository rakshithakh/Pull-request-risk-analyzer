// Shape database rows into the JSON the API returns.
const iso = (d) => (d instanceof Date ? d.toISOString() : d || null);

export function presentFinding(f) {
  return {
    id: f.id, analysisId: f.analysisId, key: f.findingKey, title: f.title, severity: f.severity, confidence: f.confidence,
    category: f.category, path: f.path, lineStart: f.lineStart, lineEnd: f.lineEnd, evidence: f.evidence,
    explanation: f.explanation, impact: f.impact, recommendation: f.recommendation, suggestedFix: f.suggestedFix,
    verificationStatus: f.verificationStatus, source: f.source, tools: f.tools, reasoningSummary: f.reasoningSummary,
    reviewStatus: f.reviewStatus, reviewNote: f.reviewNote, publishedAt: iso(f.publishedAt), createdAt: iso(f.createdAt),
  };
}

export function presentAnalysis(a, findings) {
  const md = a.metadata || {};
  const active = (findings || []).filter((f) => f.reviewStatus !== 'dismissed' && f.verificationStatus !== 'false_positive');
  return {
    id: a.id, mode: a.mode, status: a.status, currentStep: a.currentStep,
    repository: { fullName: a.repoFullName, owner: a.repoOwner, name: a.repoName, isDemo: a.isDemo },
    pullRequest: { number: a.prNumber, title: a.prTitle, author: a.prAuthor, url: a.prUrl, baseRef: a.baseRef, headRef: a.headRef, headSha: a.headSha },
    risk: a.riskScore === null || a.riskScore === undefined ? null : { score: a.riskScore, category: a.riskCategory, breakdown: a.riskBreakdown },
    summary: a.summary,
    llm: { used: a.llmUsed, model: a.llmModel, skippedReason: a.llmSkippedReason },
    incomplete: a.incomplete, incompleteReasons: a.incompleteReasons || [],
    iterations: a.iterations, tokensUsed: a.tokensUsed,
    error: a.errorCode ? { code: a.errorCode, message: a.errorMessage } : null,
    run: {
      stopReason: md.stopReason || null, toolCalls: md.toolCalls ?? null, policyViolations: md.policyViolations ?? 0,
      baselineErrors: md.baselineErrors || [], llmError: md.llmError || null, skippedFiles: md.skippedFiles || [],
      rejectedFindings: md.rejectedFindings || [], invalidModelFindings: md.invalidModelFindings || 0,
      aiOverview: md.aiOverview || null,
    },
    counts: findings ? {
      active: active.length,
      bySeverity: Object.fromEntries(['critical', 'high', 'medium', 'low', 'informational'].map((s) => [s, active.filter((f) => f.severity === s).length])),
    } : undefined,
    createdAt: iso(a.createdAt), startedAt: iso(a.startedAt), finishedAt: iso(a.finishedAt),
  };
}

export function presentStep(s) {
  return { seq: s.seq, kind: s.kind, name: s.name, status: s.status, detail: s.detail, durationMs: s.durationMs, createdAt: iso(s.createdAt) };
}

export function presentToolExecution(t) {
  return {
    seq: t.seq, iteration: t.iteration, tool: t.toolName, origin: t.origin, args: t.args, status: t.status,
    resultSummary: t.resultSummary, result: t.result, error: t.error, durationMs: t.durationMs, createdAt: iso(t.createdAt),
  };
}
