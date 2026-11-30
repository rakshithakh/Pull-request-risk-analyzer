import { RISK_MODEL } from '../agent/riskScore.js';

export function createSystemController({ config, db, github, store }) {
  return {
    async health(_req, res) {
      let database = 'ok';
      try { await db.query('SELECT 1'); } catch { database = 'unavailable'; }
      res.status(database === 'ok' ? 200 : 503).json({ data: { status: database === 'ok' ? 'ok' : 'degraded', database, databaseKind: db.kind, time: new Date().toISOString() } });
    },

    async githubStatus(_req, res) {
      res.json({ data: await github.status() });
    },

    // What the dashboard needs to know about this server. No secrets.
    settings(_req, res) {
      res.json({ data: {
        geminiConfigured: Boolean(config.gemini.apiKey), geminiModel: config.gemini.model,
        githubConfigured: github.configured, githubMethod: github.method, webhooksConfigured: Boolean(config.github.webhookSecret),
        autoAnalyzeOnWebhook: config.github.autoAnalyzeOnWebhook, authRequired: config.auth.mode === 'github' || Boolean(config.apiToken),
        authMode: config.auth.mode, githubApp: config.auth.mode === 'github' ? { slug: config.github.appSlug || null, installUrl: config.github.appSlug ? `https://github.com/apps/${config.github.appSlug}/installations/new` : null } : null,
        semgrepEnabled: Boolean(config.tools.semgrepPath && config.tools.semgrepConfig), databaseKind: db.kind,
        limits: { ...config.limits, maxIterations: config.agent.maxIterations, maxTokens: config.agent.maxTokens },
      } });
    },

    async stats(req, res) {
      res.json({ data: await store.stats({ userId: req.user?.id }) });
    },

    riskModel(_req, res) {
      res.json({ data: RISK_MODEL });
    },
  };
}
