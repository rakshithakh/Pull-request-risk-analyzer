import express from 'express';
import { asyncHandler } from '../middleware/index.js';
import { csrfProtect, requireAccess } from '../middleware/auth.js';

export function createRouter({ config, limiters, analysisController: a, systemController: s, userController: u, authRouter }) {
  const router = express.Router();
  const h = asyncHandler;

  router.get('/health', h(s.health)); // public: used by hosting platforms
  router.use('/auth', authRouter);    // sign-in routes (each checks what it needs)

  // Everything below needs access: a signed-in user (AUTH_MODE=github) or the shared API token (AUTH_MODE=none).
  router.use(requireAccess(config));
  router.use(csrfProtect(config)); // cookie sessions: every state-changing request needs the CSRF token

  router.get('/me', h(u.me));
  router.get('/repositories', h(u.repositories));
  router.get('/repositories/:owner/:repo/pulls', h(u.pulls));

  router.get('/settings', s.settings);
  router.get('/integrations/github', h(s.githubStatus));
  router.get('/stats', h(s.stats));
  router.get('/risk-model', s.riskModel);

  router.get('/demo/fixtures', a.demoFixtures);
  router.post('/demo/analyses', h(a.startDemo));

  router.post('/analyses', limiters.analyze, h(a.start));
  router.get('/analyses', h(a.list));
  router.get('/analyses/:id', h(a.get));
  router.get('/analyses/:id/steps', h(a.steps));
  router.get('/analyses/:id/findings', h(a.findings));
  router.get('/analyses/:id/report', h(a.report));
  router.post('/analyses/:id/publish', h(a.publish));

  router.get('/findings/:id', h(a.finding));
  router.patch('/findings/:id', h(a.reviewFinding));
  return router;
}
