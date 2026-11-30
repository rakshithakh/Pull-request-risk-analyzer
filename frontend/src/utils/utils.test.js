import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, describeError, getToken, setToken } from '../services/api.js';
import { confidenceCounts, filterFindings, isActive, severityCounts, verificationCounts } from './findings.js';
import { formatDuration, isFinished, lineLabel, plural, shortSha, timeAgo } from './format.js';

const f = (o = {}) => ({ id: '1', key: 'F-1', title: 'SQL injection', path: 'src/db.js', category: 'injection', severity: 'high', confidence: 'high', verificationStatus: 'confirmed', reviewStatus: 'pending', ...o });

describe('format helpers', () => {
  it('formats durations, ages, plurals, shas and line ranges', () => {
    expect(formatDuration(250)).toBe('250 ms');
    expect(formatDuration(2500)).toBe('2.5 s');
    expect(formatDuration(null)).toBe('–');
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(timeAgo('2026-01-01T11:59:50Z', now)).toBe('just now');
    expect(timeAgo('2026-01-01T11:30:00Z', now)).toBe('30 min ago');
    expect(timeAgo('2025-12-30T12:00:00Z', now)).toBe('2 d ago');
    expect(plural(1, 'finding')).toBe('1 finding');
    expect(plural(3, 'finding')).toBe('3 findings');
    expect(shortSha('abcdef1234567')).toBe('abcdef1');
    expect(lineLabel({ lineStart: 5, lineEnd: 5 })).toBe('5');
    expect(lineLabel({ lineStart: 5, lineEnd: 8 })).toBe('5-8');
    expect(lineLabel({})).toBe('');
  });
  it('knows which statuses are final', () => {
    expect(['completed', 'partial', 'failed'].every(isFinished)).toBe(true);
    expect(isFinished('running') || isFinished('queued')).toBe(false);
  });
});

describe('finding helpers', () => {
  const list = [f(), f({ id: '2', title: 'Hardcoded secret', category: 'secrets', severity: 'critical', verificationStatus: 'likely' }),
    f({ id: '3', title: 'eval used', severity: 'low', confidence: 'low', reviewStatus: 'dismissed' }), f({ id: '4', verificationStatus: 'false_positive', severity: 'medium' })];
  it('filters by severity, verification, review status and search text', () => {
    expect(filterFindings(list, { severity: 'critical' }).map((x) => x.id)).toEqual(['2']);
    expect(filterFindings(list, { verification: 'likely' }).map((x) => x.id)).toEqual(['2']);
    expect(filterFindings(list, { review: 'dismissed' }).map((x) => x.id)).toEqual(['3']);
    expect(filterFindings(list, { q: 'SECRET' }).map((x) => x.id)).toEqual(['2']);
    expect(filterFindings(list, { q: 'src/db' })).toHaveLength(4);
    expect(filterFindings(list)).toHaveLength(4);
  });
  it('counts only active findings in the charts', () => {
    expect(isActive(list[2])).toBe(false);
    expect(isActive(list[3])).toBe(false);
    expect(severityCounts(list)).toEqual({ critical: 1, high: 1, medium: 0, low: 0, informational: 0 });
    expect(confidenceCounts(list)).toEqual({ high: 2, medium: 0, low: 0 });
    expect(verificationCounts(list).false_positive).toBe(1);
  });
});

describe('api client', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  const stubFetch = (response) => vi.stubGlobal('fetch', vi.fn(async () => response));
  const res = (status, body) => ({ ok: status < 400, status, text: async () => (body === undefined ? '' : JSON.stringify(body)) });

  it('stores the token in sessionStorage and sends it as a Bearer header', async () => {
    const store = {};
    vi.stubGlobal('sessionStorage', { getItem: (k) => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: (k) => { delete store[k]; } });
    setToken('secret-token');
    expect(getToken()).toBe('secret-token');
    stubFetch(res(200, { data: { status: 'ok' } }));
    await api.health();
    expect(fetch.mock.calls[0][1].headers.Authorization).toBe('Bearer secret-token');
    setToken('');
    expect(getToken()).toBe('');
  });
  it('turns error responses into ApiError with code, message and details', async () => {
    stubFetch(res(429, { error: { code: 'github_rate_limited', message: 'slow', details: { retryAfterSeconds: 30 }, requestId: 'r1' } }));
    const err = await api.stats().catch((e) => e);
    expect(err).toBeInstanceOf(ApiError);
    expect([err.status, err.code, err.requestId]).toEqual([429, 'github_rate_limited', 'r1']);
    expect(describeError(err)).toMatch(/30 seconds/);
  });
  it('reports a clear message when the backend cannot be reached', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('failed'); }));
    const err = await api.stats().catch((e) => e);
    expect(err.code).toBe('network_error');
    expect(describeError(err)).toMatch(/Cannot reach the backend/);
  });
  it('explains missing tokens and builds query strings without empty values', async () => {
    expect(describeError(new ApiError(401, 'unauthorized', 'x'))).toMatch(/Settings/);
    stubFetch(res(200, { data: [] }));
    await api.listAnalyses({ page: 2, mode: '', status: 'failed' });
    expect(fetch.mock.calls[0][0]).toBe('/api/analyses?page=2&status=failed');
  });
});

import { buildTimeline, flattenFindings, sortFindings, timelineStats } from './timeline.js';

describe('timeline helpers', () => {
  const steps = [
    { seq: 1, kind: 'state', name: 'ingesting' }, { seq: 2, kind: 'state', name: 'baseline' }, { seq: 3, kind: 'state', name: 'investigating' },
    { seq: 4, kind: 'iteration', name: 'iteration 1' }, { seq: 5, kind: 'iteration', name: 'iteration 2' }, { seq: 6, kind: 'llm', name: 'synthesis' }, { seq: 7, kind: 'state', name: 'done' },
  ];
  const tools = [
    { seq: 1, origin: 'baseline', iteration: 0, tool: 'run_eslint', status: 'ok' }, { seq: 2, origin: 'baseline', iteration: 0, tool: 'run_secret_scan', status: 'ok' },
    { seq: 3, origin: 'model', iteration: 1, tool: 'read_diff', status: 'ok' }, { seq: 4, origin: 'model', iteration: 2, tool: 'run_shell', status: 'rejected' },
  ];
  it('places each tool under the step that caused it', () => {
    const order = buildTimeline(steps, tools).map((n) => (n.type === 'tool' ? `tool:${n.tool.tool}` : `${n.type}:${n.step.name}`));
    expect(order).toEqual(['state:ingesting', 'state:baseline', 'tool:run_eslint', 'tool:run_secret_scan', 'state:investigating', 'iteration:iteration 1', 'tool:read_diff',
      'iteration:iteration 2', 'tool:run_shell', 'llm:synthesis', 'state:done']);
  });
  it('never drops a tool even if its step is missing', () => {
    expect(buildTimeline([], tools)).toHaveLength(4);
  });
  it('summarises the run', () => {
    expect(timelineStats(steps, tools, { tokensUsed: 1200, run: { stopReason: 'model_finished' } })).toEqual({ steps: 7, toolCalls: 4, rejected: 1, failed: 0, aiRounds: 2, tokens: 1200, stopReason: 'model_finished' });
  });
  it('flattens and sorts findings from several analyses', () => {
    const analyses = [{ id: 'a1', repository: { fullName: 'o/r' }, pullRequest: { number: 1, title: 't' }, mode: 'live', createdAt: '2026-01-02T00:00:00Z' }, { id: 'a2', repository: { fullName: 'o/s' }, pullRequest: { number: 2, title: 'u' }, mode: 'demo', createdAt: '2026-01-01T00:00:00Z' }];
    const rows = flattenFindings(analyses, [[{ id: 'f1', title: 'B low', severity: 'low', verificationStatus: 'likely', path: 'x' }], [{ id: 'f2', title: 'A crit', severity: 'critical', verificationStatus: 'confirmed', path: 'y' }]]);
    expect(rows.map((r) => [r.id, r.repo, r.analysisId])).toEqual([['f1', 'o/r', 'a1'], ['f2', 'o/s', 'a2']]);
    expect(sortFindings(rows, 'severity').map((r) => r.id)).toEqual(['f2', 'f1']);
    expect(sortFindings(rows, 'severity', 'desc').map((r) => r.id)).toEqual(['f1', 'f2']);
    expect(sortFindings(rows, 'when').map((r) => r.id)).toEqual(['f1', 'f2']);
  });
});
