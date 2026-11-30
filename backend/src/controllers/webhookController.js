import { badRequest, unauthorized, unavailable } from '../utils/errors.js';
import { verifyGithubSignature } from '../integrations/webhookSignature.js';
import { GITHUB_NAME } from '../utils/validate.js';

const ACTIONS = new Set(['opened', 'synchronize', 'reopened', 'ready_for_review']);

export function createWebhookController({ config, analysisService, store, logger }) {
  const seen = new Set(); // recent delivery IDs, so a redelivered event is not processed twice
  return async function handleWebhook(req, res) {
    if (!config.github.webhookSecret) throw unavailable('webhooks_not_configured', 'GITHUB_WEBHOOK_SECRET is not set');
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.from('');
    if (!verifyGithubSignature(config.github.webhookSecret, raw, req.get('x-hub-signature-256'))) throw unauthorized('Invalid webhook signature');

    const delivery = req.get('x-github-delivery') || '';
    if (delivery && seen.has(delivery)) return res.status(200).json({ data: { status: 'duplicate_delivery' } });
    if (delivery) { seen.add(delivery); if (seen.size > 1000) seen.delete(seen.values().next().value); }

    let payload;
    try { payload = JSON.parse(raw.toString('utf8')); } catch { throw badRequest('Webhook body is not valid JSON'); }
    const event = req.get('x-github-event');
    if (event === 'ping') return res.json({ data: { status: 'pong' } });
    // Installations of the GitHub App changed: keep our records in step with GitHub.
    if (event === 'installation' && payload.installation?.id) {
      const i = payload.installation;
      if (payload.action === 'deleted') await store.removeInstallation(i.id);
      else if (payload.action === 'suspend') await store.setInstallationSuspended(i.id, new Date());
      else if (payload.action === 'unsuspend') await store.setInstallationSuspended(i.id, null);
      else if (payload.action === 'created') await store.upsertInstallation({ id: i.id, accountLogin: i.account?.login || '', accountType: i.account?.type, repositorySelection: i.repository_selection });
      return res.json({ data: { status: 'recorded', action: payload.action } });
    }
    // Multi-user mode: analyses are started by signed-in people, never by a webhook (it has no user to own the result).
    if (config.auth.mode === 'github') return res.status(202).json({ data: { status: 'ignored', reason: 'multi_user_mode' } });
    if (event !== 'pull_request' || !ACTIONS.has(payload.action)) return res.status(202).json({ data: { status: 'ignored', event, action: payload.action } });

    const owner = payload.repository?.owner?.login;
    const repo = payload.repository?.name;
    const number = payload.pull_request?.number;
    if (!GITHUB_NAME.test(owner || '') || !GITHUB_NAME.test(repo || '') || !Number.isInteger(number)) throw badRequest('Webhook payload is missing repository or pull request details');
    if (!config.github.autoAnalyzeOnWebhook) {
      return res.status(202).json({ data: { status: 'received', analysis: null, note: 'AUTO_ANALYZE_ON_WEBHOOK is off, so nothing was started.' } });
    }
    try {
      // Never send private code to the AI automatically from a webhook.
      const started = await analysisService.startLive({ owner, repo, number, useAi: !payload.repository.private });
      return res.status(202).json({ data: { status: 'started', analysisId: started.analysisId } });
    } catch (err) {
      if (err.code === 'conflict') return res.status(202).json({ data: { status: 'already_running' } });
      logger.warn('webhook analysis could not start', { error: err });
      throw err;
    }
  };
}
