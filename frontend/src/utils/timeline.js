// Turns the two lists the backend gives us (agent steps and tool executions) into one ordered
// story: each state, then the tools that ran in it, then each AI round and the tools it asked for.
export function buildTimeline(steps = [], tools = []) {
  const used = new Set();
  const take = (predicate) => tools.filter((t) => { if (used.has(t.seq) || !predicate(t)) return false; used.add(t.seq); return true; });
  const nodes = [];
  for (const s of steps) {
    nodes.push({ id: `step-${s.seq}`, type: s.kind === 'state' ? 'state' : s.kind, step: s });
    if (s.kind === 'state' && s.name === 'baseline') for (const t of take((x) => x.origin === 'baseline')) nodes.push({ id: `tool-${t.seq}`, type: 'tool', tool: t });
    if (s.kind === 'iteration') {
      const round = Number((/(\d+)/.exec(s.name) || [])[1]);
      for (const t of take((x) => x.origin === 'model' && x.iteration === round)) nodes.push({ id: `tool-${t.seq}`, type: 'tool', tool: t });
    }
  }
  for (const t of tools) if (!used.has(t.seq)) nodes.push({ id: `tool-${t.seq}`, type: 'tool', tool: t });
  return nodes;
}

export function timelineStats(steps = [], tools = [], analysis = null) {
  return {
    steps: steps.length,
    toolCalls: tools.length,
    rejected: tools.filter((t) => t.status === 'rejected').length,
    failed: tools.filter((t) => t.status === 'error' || t.status === 'timeout').length,
    aiRounds: steps.filter((s) => s.kind === 'iteration').length,
    tokens: analysis?.tokensUsed ?? 0,
    stopReason: analysis?.run?.stopReason || null,
  };
}

// Group findings from several analyses into one flat list for the Findings inbox.
export function flattenFindings(analyses, findingLists) {
  const rows = [];
  analyses.forEach((a, i) => {
    for (const f of findingLists[i] || []) {
      rows.push({ ...f, analysisId: a.id, repo: a.repository.fullName, prNumber: a.pullRequest.number, prTitle: a.pullRequest.title, mode: a.mode, analysisCreatedAt: a.createdAt });
    }
  });
  return rows;
}

const SEV_RANK = { critical: 0, high: 1, medium: 2, low: 3, informational: 4 };
const VER_RANK = { confirmed: 0, likely: 1, unverified: 2, false_positive: 3 };
export function sortFindings(rows, key = 'severity', dir = 'asc') {
  const sign = dir === 'asc' ? 1 : -1;
  const value = { severity: (r) => SEV_RANK[r.severity], verification: (r) => VER_RANK[r.verificationStatus], title: (r) => r.title.toLowerCase(), path: (r) => r.path, repo: (r) => r.repo, when: (r) => -new Date(r.analysisCreatedAt).getTime() }[key] || ((r) => SEV_RANK[r.severity]);
  return [...rows].sort((a, b) => { const x = value(a); const y = value(b); return (x < y ? -1 : x > y ? 1 : a.title.localeCompare(b.title)) * sign; });
}
