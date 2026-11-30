// Starts analyses, runs them in the background, and answers questions about them.
import { badRequest, conflict, forbidden, notFound, unauthorized } from '../utils/errors.js';
import { ScriptedProvider } from '../integrations/scriptedProvider.js';
import { FixtureSource } from '../demo/fixtureSource.js';
import { computeRisk } from '../agent/riskScore.js';
import { presentAnalysis, presentFinding, presentStep, presentToolExecution } from './presenters.js';

const MAX_CONCURRENT = 2;

export function createAnalysisService({ config, store, logger, github, orchestrator, createProvider, demoFixtures, eslintRunner }) {
  // A tiny in-process job queue: at most MAX_CONCURRENT analyses run at once.
  const waiting = [];
  const pending = new Set();
  let active = 0;

  function pump() {
    while (active < MAX_CONCURRENT && waiting.length > 0) {
      const job = waiting.shift();
      active += 1;
      job().finally(() => { active -= 1; pump(); });
    }
  }
  function schedule(work) {
    const promise = new Promise((resolve) => {
      waiting.push(async () => {
        try { await work(); } catch (err) { logger.error('background job failed', { error: err }); } finally { resolve(); }
      });
    });
    pending.add(promise);
    promise.finally(() => pending.delete(promise));
    pump();
    return promise;
  }
  const idle = async () => { while (pending.size > 0) await Promise.all([...pending]); };

  // Multi-user mode: every row belongs to a user, and every read checks that. "Not yours" looks exactly like "does not exist".
  function assertOwner(row, actor) {
    if (actor.userId && String(row.userId) !== String(actor.userId)) throw notFound('Analysis not found');
  }

  async function startLive({ owner, repo, number, useAi = true, confirmPrivateRepoAi = false, installationId = null }, actor = {}) {
    let installation = null;
    if (config.auth.mode === 'github') {
      if (!actor.userId) throw unauthorized('Sign in with GitHub to continue');
      if (!installationId) throw badRequest('Choose a repository from your GitHub App installations (installationId is required)', { field: 'installationId' });
      installation = await store.getUserInstallation(actor.userId, installationId);
      if (!installation) throw forbidden('You are not authorized to use that GitHub App installation');
      if (installation.suspendedAt) throw conflict('That GitHub App installation is suspended');
    }
    const via = { installationId: installation ? installation.id : undefined };
    // The installation's own token can only see the repositories it was granted: anything else is a 404 from GitHub.
    const pr = await github.getPullRequest(owner, repo, number, via); // fails fast with a clear error
    const provider = useAi ? createProvider() : null;
    if (pr.isPrivate && provider && !confirmPrivateRepoAi) {
      throw badRequest('This repository is private. Analyzing it with AI sends code to the Gemini API. Send confirmPrivateRepoAi: true to allow that, or useAi: false to use deterministic tools only.', { field: 'confirmPrivateRepoAi' });
    }
    const repoRow = await store.upsertRepository({ owner, name: repo });
    const prRow = await store.upsertPullRequest({ repositoryId: repoRow.id, number, title: pr.title, author: pr.author, baseRef: pr.baseRef, headRef: pr.headRef, headSha: pr.headSha, htmlUrl: pr.htmlUrl, state: pr.state });
    const existing = await store.findActiveAnalysis(prRow.id, pr.headSha, actor.userId || null);
    if (existing) throw conflict('An analysis of this commit is already running', { analysisId: existing });
    const analysisId = await store.createAnalysis({ pullRequestId: prRow.id, headSha: pr.headSha, mode: 'live', userId: actor.userId || null, installationId: installation ? installation.id : null });
    const skipped = !useAi ? 'disabled_by_request' : !provider ? 'gemini_not_configured' : null;
    schedule(() => orchestrator.run({
      analysisId, source: github, ref: { owner, repo, number, installationId: installation ? installation.id : undefined }, provider, mode: 'live',
      llmSkippedReason: skipped, llmModel: provider ? config.gemini.model : null, eslintRunner,
    }));
    return { analysisId, status: 'queued' };
  }

  async function startDemo({ fixtureId }, actor = {}) {
    if (config.auth.mode === 'github' && !actor.userId) throw unauthorized('Sign in with GitHub to continue');
    const fixture = demoFixtures.get(fixtureId);
    if (!fixture) throw notFound(`Unknown demo fixture "${fixtureId}"`);
    const repoRow = await store.upsertRepository({ owner: fixture.repo.owner, name: fixture.repo.name, isDemo: true });
    const pr = await new FixtureSource(fixture).getPullRequest();
    const prRow = await store.upsertPullRequest({ repositoryId: repoRow.id, number: pr.number, title: pr.title, author: pr.author, baseRef: pr.baseRef, headRef: pr.headRef, headSha: pr.headSha, htmlUrl: null, state: pr.state });
    const analysisId = await store.createAnalysis({ pullRequestId: prRow.id, headSha: pr.headSha, mode: 'demo', userId: actor.userId || null });
    schedule(() => orchestrator.run({
      analysisId, source: new FixtureSource(fixture), ref: { owner: fixture.repo.owner, repo: fixture.repo.name, number: pr.number },
      provider: new ScriptedProvider(fixture.script), mode: 'demo', llmModel: 'DEMO scripted responses (not Gemini)', eslintRunner,
    }));
    return { analysisId, status: 'queued' };
  }

  async function getAnalysis(id, actor = {}) {
    const row = await getRow(id, actor);
    return presentAnalysis(row, (await store.listFindings(id)));
  }

  async function getRow(id, actor = {}) {
    const row = await store.getAnalysis(id);
    if (!row) throw notFound('Analysis not found');
    assertOwner(row, actor);
    return row;
  }

  async function getSteps(id, actor = {}) {
    await getRow(id, actor);
    const [steps, tools] = await Promise.all([store.listSteps(id), store.listToolExecutions(id)]);
    return { steps: steps.map(presentStep), toolExecutions: tools.map(presentToolExecution) };
  }

  async function listFindings(id, { severity, verification, review, q } = {}, actor = {}) {
    await getRow(id, actor);
    let rows = (await store.listFindings(id)).map(presentFinding);
    if (severity) rows = rows.filter((f) => f.severity === severity);
    if (verification) rows = rows.filter((f) => f.verificationStatus === verification);
    if (review) rows = rows.filter((f) => f.reviewStatus === review);
    if (q) {
      const needle = q.toLowerCase();
      rows = rows.filter((f) => `${f.title} ${f.path} ${f.category} ${f.key}`.toLowerCase().includes(needle));
    }
    return rows;
  }

  async function list({ page, pageSize, repo, mode, status }, actor = {}) {
    const { items, total } = await store.listAnalyses({ limit: pageSize, offset: (page - 1) * pageSize, repo, mode, status, userId: actor.userId });
    const findings = await store.findingsForAnalyses(items.map((a) => a.id));
    return { items: items.map((a) => presentAnalysis(a, findings.filter((f) => f.analysisId === a.id))), total };
  }

  async function getFinding(id, actor = {}) {
    const f = await store.getFinding(id);
    if (!f) throw notFound('Finding not found');
    try { await getRow(f.analysisId, actor); } catch { throw notFound('Finding not found'); }
    return { ...presentFinding(f), decisions: (await store.listDecisions(id)).map((d) => ({ decision: d.decision, note: d.note, decidedBy: d.decidedBy, createdAt: d.createdAt })) };
  }

  // Recompute the score after a human changes a finding, so the score reflects the review.
  async function rescore(analysisId) {
    const row = await store.getAnalysis(analysisId);
    const findings = await store.listFindings(analysisId);
    const risk = computeRisk(findings, { incomplete: row.incomplete });
    await store.updateAnalysis(analysisId, { riskScore: risk.score, riskCategory: risk.category, riskBreakdown: risk.breakdown });
  }

  async function reviewFinding(id, { reviewStatus, note, falsePositive }, decidedBy, actor = {}) {
    const existing = await store.getFinding(id);
    if (!existing) throw notFound('Finding not found');
    try { await getRow(existing.analysisId, actor); } catch { throw notFound('Finding not found'); }
    if (falsePositive && reviewStatus !== 'dismissed') throw badRequest('falsePositive can only be set when dismissing a finding', { field: 'falsePositive' });
    if (existing.publishedAt && reviewStatus !== 'approved') throw conflict('This finding was already published to GitHub');
    await store.setFindingReview(id, { reviewStatus, note, decidedBy });
    if (falsePositive) await store.setFindingVerification(id, 'false_positive');
    await rescore(existing.analysisId);
    return getFinding(id, actor);
  }

  return { startLive, startDemo, getAnalysis, getRow, getSteps, listFindings, list, getFinding, reviewFinding, idle };
}
