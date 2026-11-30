// Publishing review comments to GitHub. This is the one "consequential" action in the app,
// so it has several gates: a human must have approved each finding, the request must say
// confirm=true, the pull request must still be at the analysed commit, and demo runs can
// never be published.
import { AppError, badRequest, conflict, forbidden } from '../utils/errors.js';

const LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', informational: 'Info' };

export function commentBody(f) {
  const parts = [`**${LABEL[f.severity]} · ${f.verificationStatus}: ${f.title}**`, '', f.explanation, '', `**Why it matters:** ${f.impact}`, '', `**Suggested change:** ${f.recommendation}`];
  if (f.suggestedFix) parts.push('', 'Example:', '```', f.suggestedFix, '```');
  parts.push('', `<sub>PR Risk Analyzer (AI-assisted, heuristic). A person approved this comment. Source: ${f.source}${f.tools.length ? ` (${f.tools.join(', ')})` : ''}. It may be wrong, so please verify.</sub>`);
  return parts.join('\n');
}

export function createPublishService({ store, github, logger, config }) {
  return async function publish({ analysis, findingIds, confirm, dryRun }, actor = {}) {
    if (analysis.mode === 'demo') throw badRequest('Demo analyses cannot be published to GitHub');
    if (!['completed', 'partial'].includes(analysis.status)) throw conflict('The analysis has not finished yet');

    const all = await store.listFindings(analysis.id);
    const chosen = findingIds ? all.filter((f) => findingIds.includes(f.id)) : all.filter((f) => f.reviewStatus === 'approved');
    if (findingIds && chosen.length !== findingIds.length) throw badRequest('Some finding IDs do not belong to this analysis');
    const notApproved = chosen.filter((f) => f.reviewStatus !== 'approved');
    if (notApproved.length) throw badRequest(`Only approved findings can be published. Not approved: ${notApproved.map((f) => f.findingKey).join(', ')}`);
    const fresh = chosen.filter((f) => !f.publishedAt);
    if (fresh.length === 0) throw badRequest('There are no approved, unpublished findings to publish');

    const comments = fresh.map((f) => ({
      path: f.path, line: f.lineStart, side: 'RIGHT',
      body: commentBody({ ...f, tools: f.tools || [] }),
    }));
    if (dryRun) return { dryRun: true, wouldPost: comments.map((c) => ({ path: c.path, line: c.line, body: c.body })) };
    if (confirm !== true) throw badRequest('Publishing needs confirm: true');

    // Multi-user mode: the person must STILL have access to the installation, and that must have been confirmed
    // by GitHub recently (every sign-in re-checks it). Otherwise they are asked to reconnect first.
    let installationId;
    if (config?.auth?.mode === 'github') {
      if (!analysis.installationId) throw badRequest('This analysis has no GitHub installation to publish through');
      const link = await store.getUserInstallation(actor.userId, analysis.installationId);
      if (!link) throw forbidden('You no longer have access to this GitHub installation');
      if (Date.now() - new Date(link.verifiedAt).getTime() > config.auth.publishReauthHours * 3600 * 1000) {
        throw new AppError(403, 'reauth_required', 'Please reconnect GitHub to confirm you still have access, then publish again.');
      }
      installationId = Number(analysis.installationId);
    }

    const { repoOwner: owner, repoName: repo, prNumber: number } = analysis;
    const current = await github.getPullRequest(owner, repo, number, { installationId });
    if (current.headSha !== analysis.headSha) {
      throw conflict('The pull request has new commits since this analysis. Run a new analysis before publishing.', { analysedSha: analysis.headSha, currentSha: current.headSha });
    }
    const summary = `PR Risk Analyzer found ${fresh.length} item(s) for review. These were approved by a person. They come from deterministic tools and an AI reviewer and can be wrong.`;
    let mode = 'review';
    let result;
    try {
      result = await github.createReview(owner, repo, number, { commitId: analysis.headSha, body: summary, comments, installationId });
    } catch (err) {
      if (err.status !== 422) throw err;
      // An anchor was rejected: post one plain comment listing the findings instead.
      const list = fresh.map((f) => `- **${LABEL[f.severity]}** \`${f.path}:${f.lineStart}\` ${f.title}`).join('\n');
      result = await github.createIssueComment(owner, repo, number, `${summary}\n\n${list}`, { installationId });
      mode = 'summary';
      logger.warn('review comments rejected by GitHub, posted a summary instead', { analysisId: analysis.id });
    }
    await store.recordPublished({ analysisId: analysis.id, githubReviewId: result.id, headSha: analysis.headSha, findingIds: fresh.map((f) => f.id), publishedBy: actor.login || null });
    return { dryRun: false, published: fresh.length, mode, githubId: result.id };
  };
}
