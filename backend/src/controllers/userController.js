// Profile and repository selection (multi-user mode).
import { GITHUB_NAME } from '../utils/validate.js';
import { badRequest, forbidden, notFound } from '../utils/errors.js';
import { int, str } from '../utils/validate.js';

export const presentUser = (u) => ({ id: u.id, login: u.login, name: u.name || null, avatarUrl: u.avatarUrl || null, createdAt: u.createdAt || null });

export function appInfo(config) {
  const slug = config.github.appSlug || null;
  return { slug, installUrl: slug ? `https://github.com/apps/${slug}/installations/new` : null };
}

export function createUserController({ config, store, github }) {
  const multiUserOnly = () => { if (config.auth.mode !== 'github') throw notFound('This is only available when AUTH_MODE=github'); };
  return {
    // The signed-in user's profile, their GitHub App installations, and their session.
    async me(req, res) {
      multiUserOnly();
      const [installations, sessions] = await Promise.all([store.listUserInstallations(req.user.id), store.countSessions(req.user.id)]);
      res.json({ data: {
        user: presentUser(req.user),
        installations: installations.map((i) => ({ id: i.id, account: i.accountLogin, accountType: i.accountType, repositorySelection: i.repositorySelection, suspended: Boolean(i.suspendedAt), verifiedAt: i.verifiedAt })),
        session: { createdAt: req.session.createdAt, expiresAt: req.session.expiresAt, activeSessions: sessions },
        publishReauthHours: config.auth.publishReauthHours, app: appInfo(config),
      } });
    },

    // Repositories the user may analyze: exactly the repositories of the installations GitHub says they can use.
    async repositories(req, res) {
      multiUserOnly();
      const installs = await store.listUserInstallations(req.user.id);
      const installations = await Promise.all(installs.map(async (i) => {
        const base = { id: i.id, account: i.accountLogin, accountType: i.accountType, repositorySelection: i.repositorySelection, suspended: Boolean(i.suspendedAt), verifiedAt: i.verifiedAt, repositories: [] };
        if (i.suspendedAt) return { ...base, error: { code: 'suspended', message: 'This installation is suspended on GitHub.' } };
        try { return { ...base, repositories: await github.listInstallationRepositories(i.id) }; } catch (err) {
          return { ...base, error: { code: err.code || 'github_error', message: err.message } };
        }
      }));
      res.json({ data: { installations, app: appInfo(config) } });
    },

    async pulls(req, res) {
      multiUserOnly();
      const owner = str(req.params.owner, 'owner', { max: 100, pattern: GITHUB_NAME });
      const repo = str(req.params.repo, 'repo', { max: 100, pattern: GITHUB_NAME });
      const installationId = int(req.query.installationId, 'installationId', { min: 1 });
      const link = await store.getUserInstallation(req.user.id, installationId);
      if (!link) throw forbidden('You are not authorized to use that GitHub App installation');
      if (link.suspendedAt) throw badRequest('That installation is suspended');
      res.json({ data: await github.listOpenPullRequests(owner, repo, { installationId }) });
    },
  };
}
