// All SQL lives here. The rest of the app calls these functions and never writes SQL itself.
// Every value is passed as a parameter ($1, $2, ...) so user input can never change the query.
import { randomUUID } from 'node:crypto';

const camelKey = (key) => key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
const camel = (row) => (row ? Object.fromEntries(Object.entries(row).map(([k, v]) => [camelKey(k), v])) : null);
const toJson = (value) => (value === undefined || value === null ? null : JSON.stringify(value));
const asNumber = (value) => Number(value);

// Which analysis fields may be updated, and which database column each one maps to.
const ANALYSIS_COLUMNS = {
  status: 'status', currentStep: 'current_step', llmUsed: 'llm_used', llmModel: 'llm_model',
  llmSkippedReason: 'llm_skipped_reason', incomplete: 'incomplete', incompleteReasons: 'incomplete_reasons',
  riskScore: 'risk_score', riskCategory: 'risk_category', riskBreakdown: 'risk_breakdown', summary: 'summary',
  iterations: 'iterations', tokensUsed: 'tokens_used', errorCode: 'error_code', errorMessage: 'error_message',
  metadata: 'metadata', startedAt: 'started_at', finishedAt: 'finished_at',
};
const ANALYSIS_JSON = new Set(['incompleteReasons', 'riskBreakdown', 'metadata']);

const ANALYSIS_SELECT = `
  SELECT a.*, p.number AS pr_number, p.title AS pr_title, p.author AS pr_author, p.html_url AS pr_url,
         p.base_ref AS base_ref, p.head_ref AS head_ref,
         r.full_name AS repo_full_name, r.owner AS repo_owner, r.name AS repo_name, r.is_demo AS is_demo
  FROM analysis_runs a
  JOIN pull_requests p ON p.id = a.pull_request_id
  JOIN repositories r ON r.id = p.repository_id`;

export function createStore(db) {
  return {
    // ----- repositories and pull requests -------------------------------------------
    async upsertRepository({ owner, name, defaultBranch = null, isDemo = false }) {
      const { rows } = await db.query(
        `INSERT INTO repositories (id, owner, name, full_name, default_branch, is_demo)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (full_name) DO UPDATE SET default_branch = EXCLUDED.default_branch, updated_at = now()
         RETURNING *`,
        [randomUUID(), owner, name, `${owner}/${name}`, defaultBranch, isDemo],
      );
      return camel(rows[0]);
    },

    async upsertPullRequest({ repositoryId, number, title, author, baseRef, headRef, headSha, htmlUrl, state }) {
      const { rows } = await db.query(
        `INSERT INTO pull_requests (id, repository_id, number, title, author, base_ref, head_ref, head_sha, html_url, state)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
         ON CONFLICT (repository_id, number) DO UPDATE SET
           title = EXCLUDED.title, author = EXCLUDED.author, base_ref = EXCLUDED.base_ref,
           head_ref = EXCLUDED.head_ref, head_sha = EXCLUDED.head_sha, html_url = EXCLUDED.html_url,
           state = EXCLUDED.state, updated_at = now()
         RETURNING *`,
        [randomUUID(), repositoryId, number, title || '(no title)', author || null, baseRef || null,
          headRef || null, headSha || null, htmlUrl || null, state || null],
      );
      return camel(rows[0]);
    },

    // ----- analysis runs ---------------------------------------------------------------
    async createAnalysis({ pullRequestId, headSha, mode, userId = null, installationId = null }) {
      const { rows } = await db.query(
        `INSERT INTO analysis_runs (id, pull_request_id, head_sha, mode, status, current_step, user_id, installation_id)
         VALUES ($1, $2, $3, $4, 'queued', 'queued', $5, $6) RETURNING id`,
        [randomUUID(), pullRequestId, headSha, mode, userId, installationId],
      );
      return rows[0].id;
    },

    // "Already running" is checked per user, so one user can never learn that another is analysing a PR.
    async findActiveAnalysis(pullRequestId, headSha, userId = null) {
      const owner = userId ? 'AND user_id = $3' : 'AND user_id IS NULL';
      const { rows } = await db.query(
        `SELECT id FROM analysis_runs
         WHERE pull_request_id = $1 AND head_sha = $2 AND status IN ('queued', 'running') ${owner} LIMIT 1`,
        userId ? [pullRequestId, headSha, userId] : [pullRequestId, headSha],
      );
      return rows[0]?.id || null;
    },

    async updateAnalysis(id, patch) {
      const sets = [];
      const params = [];
      for (const [key, value] of Object.entries(patch)) {
        const column = ANALYSIS_COLUMNS[key];
        if (!column) throw new Error(`updateAnalysis: unknown field "${key}"`);
        params.push(ANALYSIS_JSON.has(key) ? toJson(value) : value);
        sets.push(`${column} = $${params.length}`);
      }
      if (sets.length === 0) return;
      params.push(id);
      await db.query(`UPDATE analysis_runs SET ${sets.join(', ')} WHERE id = $${params.length}`, params);
    },

    async getAnalysis(id) {
      const { rows } = await db.query(`${ANALYSIS_SELECT} WHERE a.id = $1`, [id]);
      return camel(rows[0]);
    },

    async listAnalyses({ limit, offset, repo, mode, status, userId }) {
      const where = [];
      const params = [];
      if (userId) { params.push(userId); where.push(`a.user_id = $${params.length}`); }
      if (repo) { params.push(repo); where.push(`r.full_name = $${params.length}`); }
      if (mode) { params.push(mode); where.push(`a.mode = $${params.length}`); }
      if (status) { params.push(status); where.push(`a.status = $${params.length}`); }
      const clause = where.length ? `WHERE ${where.join(' AND ')}` : '';
      const total = await db.query(
        `SELECT COUNT(*) AS c FROM analysis_runs a
         JOIN pull_requests p ON p.id = a.pull_request_id JOIN repositories r ON r.id = p.repository_id ${clause}`,
        params,
      );
      const { rows } = await db.query(
        `${ANALYSIS_SELECT} ${clause} ORDER BY a.created_at DESC LIMIT ${Number(limit)} OFFSET ${Number(offset)}`,
        params,
      );
      return { items: rows.map(camel), total: asNumber(total.rows[0].c) };
    },

    // ----- agent timeline -----------------------------------------------------------
    async insertStep({ analysisId, seq, kind, name, status, detail, durationMs }) {
      await db.query(
        `INSERT INTO agent_steps (id, analysis_id, seq, kind, name, status, detail, duration_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [randomUUID(), analysisId, seq, kind, name, status, toJson(detail), durationMs ?? null],
      );
    },
    async listSteps(analysisId) {
      const { rows } = await db.query('SELECT * FROM agent_steps WHERE analysis_id = $1 ORDER BY seq', [analysisId]);
      return rows.map(camel);
    },

    async insertToolExecution(t) {
      await db.query(
        `INSERT INTO tool_executions
           (id, analysis_id, seq, iteration, tool_name, origin, args, status, result_summary, result, error, duration_ms)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [randomUUID(), t.analysisId, t.seq, t.iteration, t.toolName, t.origin, toJson(t.args), t.status,
          t.resultSummary ?? null, toJson(t.result), t.error ?? null, t.durationMs ?? null],
      );
    },
    async listToolExecutions(analysisId) {
      const { rows } = await db.query('SELECT * FROM tool_executions WHERE analysis_id = $1 ORDER BY seq', [analysisId]);
      return rows.map(camel);
    },

    // ----- findings -----------------------------------------------------------------
    async insertFindings(analysisId, findings) {
      await db.tx(async (tx) => {
        for (const f of findings) {
          await tx.query(
            `INSERT INTO findings
               (id, analysis_id, finding_key, title, severity, confidence, category, path, line_start, line_end,
                evidence, explanation, impact, recommendation, suggested_fix, verification_status, source, tools,
                reasoning_summary)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
            [randomUUID(), analysisId, f.key, f.title, f.severity, f.confidence, f.category, f.path,
              f.lineStart ?? null, f.lineEnd ?? null, toJson(f.evidence), f.explanation, f.impact,
              f.recommendation, f.suggestedFix ?? null, f.verificationStatus, f.source, toJson(f.tools),
              f.reasoningSummary ?? null],
          );
        }
      });
    },

    async listFindings(analysisId) {
      const { rows } = await db.query('SELECT * FROM findings WHERE analysis_id = $1 ORDER BY created_at, finding_key', [analysisId]);
      return rows.map(camel);
    },

    // Light version of listFindings for many analyses at once (used by the history list).
    async findingsForAnalyses(ids) {
      if (ids.length === 0) return [];
      const placeholders = ids.map((_, i) => `$${i + 1}`).join(', ');
      const { rows } = await db.query(
        `SELECT analysis_id, severity, review_status, verification_status FROM findings WHERE analysis_id IN (${placeholders})`, ids);
      return rows.map(camel);
    },

    async getFinding(id) {
      const { rows } = await db.query('SELECT * FROM findings WHERE id = $1', [id]);
      return camel(rows[0]);
    },

    async setFindingReview(id, { reviewStatus, note, decidedBy }) {
      return db.tx(async (tx) => {
        const { rows } = await tx.query(
          'UPDATE findings SET review_status = $1, review_note = $2 WHERE id = $3 RETURNING *',
          [reviewStatus, note ?? null, id],
        );
        if (rows.length === 0) return null;
        await tx.query(
          'INSERT INTO review_decisions (id, finding_id, decision, note, decided_by) VALUES ($1, $2, $3, $4, $5)',
          [randomUUID(), id, reviewStatus, note ?? null, decidedBy ?? null],
        );
        return camel(rows[0]);
      });
    },

    async setFindingVerification(id, verificationStatus) {
      await db.query('UPDATE findings SET verification_status = $1 WHERE id = $2', [verificationStatus, id]);
    },

    // The agent runs inside this server process. After a restart nothing is still running,
    // so anything left "queued" or "running" is marked failed instead of hanging forever.
    async failStaleRuns() {
      const { rowCount } = await db.query(
        `UPDATE analysis_runs SET status = 'failed', current_step = 'failed', error_code = 'server_restarted',
           error_message = 'The server restarted while this analysis was running. Start it again.', finished_at = now()
         WHERE status IN ('queued', 'running')`);
      return rowCount || 0;
    },

    async listDecisions(findingId) {
      const { rows } = await db.query('SELECT * FROM review_decisions WHERE finding_id = $1 ORDER BY created_at', [findingId]);
      return rows.map(camel);
    },

    async recordPublished({ analysisId, githubReviewId, headSha, findingIds, publishedBy = null }) {
      await db.tx(async (tx) => {
        await tx.query(
          'INSERT INTO published_reviews (id, analysis_id, github_review_id, head_sha, comment_count, published_by) VALUES ($1, $2, $3, $4, $5, $6)',
          [randomUUID(), analysisId, githubReviewId ? String(githubReviewId) : null, headSha, findingIds.length, publishedBy],
        );
        for (const id of findingIds) await tx.query('UPDATE findings SET published_at = now() WHERE id = $1', [id]);
      });
    },

    // ----- users (sign-up and sign-in are the same step: upsert by GitHub's numeric user id) -----
    async upsertUser({ githubUserId, login, name, avatarUrl }) {
      const { rows } = await db.query(
        `INSERT INTO users (id, github_user_id, login, name, avatar_url) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (github_user_id) DO UPDATE SET login = EXCLUDED.login, name = EXCLUDED.name,
           avatar_url = EXCLUDED.avatar_url, last_login_at = now()
         RETURNING *`,
        [randomUUID(), githubUserId, login, name || null, avatarUrl || null],
      );
      return camel(rows[0]);
    },

    async getUser(id) {
      const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [id]);
      return camel(rows[0]);
    },

    // ----- sessions (only a hash of the token is stored) --------------------------------------------
    async createSession({ idHash, userId, csrfToken, userAgent, expiresAt }) {
      await db.query(
        'INSERT INTO sessions (id_hash, user_id, csrf_token, user_agent, expires_at) VALUES ($1, $2, $3, $4, $5)',
        [idHash, userId, csrfToken, userAgent || null, expiresAt],
      );
    },
    async getSession(idHash) {
      const { rows } = await db.query(
        `SELECT s.id_hash, s.user_id, s.csrf_token, s.created_at AS session_created_at, s.last_seen_at, s.expires_at,
                u.github_user_id, u.login, u.name, u.avatar_url, u.created_at AS user_created_at
         FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id_hash = $1`, [idHash]);
      return camel(rows[0]);
    },
    async touchSession(idHash) { await db.query('UPDATE sessions SET last_seen_at = now() WHERE id_hash = $1', [idHash]); },
    async deleteSession(idHash) { await db.query('DELETE FROM sessions WHERE id_hash = $1', [idHash]); },
    async deleteUserSessions(userId) {
      const { rowCount } = await db.query('DELETE FROM sessions WHERE user_id = $1', [userId]);
      return rowCount || 0;
    },
    async deleteExpiredSessions() { await db.query('DELETE FROM sessions WHERE expires_at < now()'); },
    async countSessions(userId) {
      const { rows } = await db.query('SELECT COUNT(*) AS c FROM sessions WHERE user_id = $1 AND expires_at > now()', [userId]);
      return asNumber(rows[0].c);
    },

    // ----- GitHub App installations --------------------------------------------------------------------
    // Replace the user's links with exactly what GitHub says they can access right now.
    async syncUserInstallations(userId, installations) {
      await db.tx(async (tx) => {
        for (const i of installations) {
          await tx.query(
            `INSERT INTO installations (id, account_login, account_type, repository_selection, suspended_at)
             VALUES ($1, $2, $3, $4, $5)
             ON CONFLICT (id) DO UPDATE SET account_login = EXCLUDED.account_login, account_type = EXCLUDED.account_type,
               repository_selection = EXCLUDED.repository_selection, suspended_at = EXCLUDED.suspended_at, updated_at = now()`,
            [i.id, i.accountLogin, i.accountType || null, i.repositorySelection || null, i.suspendedAt || null],
          );
        }
        const keep = installations.map((i) => i.id);
        const { rows } = await tx.query('SELECT installation_id FROM user_installations WHERE user_id = $1', [userId]);
        for (const r of rows) {
          if (!keep.includes(Number(r.installation_id))) await tx.query('DELETE FROM user_installations WHERE user_id = $1 AND installation_id = $2', [userId, r.installation_id]);
        }
        for (const id of keep) {
          const has = await tx.query('SELECT 1 FROM user_installations WHERE user_id = $1 AND installation_id = $2', [userId, id]);
          if (has.rows.length) await tx.query('UPDATE user_installations SET verified_at = now() WHERE user_id = $1 AND installation_id = $2', [userId, id]);
          else await tx.query('INSERT INTO user_installations (user_id, installation_id) VALUES ($1, $2)', [userId, id]);
        }
      });
    },
    async listUserInstallations(userId) {
      const { rows } = await db.query(
        `SELECT i.id, i.account_login, i.account_type, i.repository_selection, i.suspended_at, ui.verified_at
         FROM user_installations ui JOIN installations i ON i.id = ui.installation_id
         WHERE ui.user_id = $1 ORDER BY i.account_login`, [userId]);
      return rows.map((r) => ({ ...camel(r), id: Number(r.id) }));
    },
    async getUserInstallation(userId, installationId) {
      const { rows } = await db.query(
        `SELECT i.id, i.account_login, i.account_type, i.repository_selection, i.suspended_at, ui.verified_at
         FROM user_installations ui JOIN installations i ON i.id = ui.installation_id
         WHERE ui.user_id = $1 AND i.id = $2`, [userId, installationId]);
      return rows[0] ? { ...camel(rows[0]), id: Number(rows[0].id) } : null;
    },
    async upsertInstallation({ id, accountLogin, accountType, repositorySelection, suspendedAt = null }) {
      await db.query(
        `INSERT INTO installations (id, account_login, account_type, repository_selection, suspended_at) VALUES ($1, $2, $3, $4, $5)
         ON CONFLICT (id) DO UPDATE SET account_login = EXCLUDED.account_login, account_type = EXCLUDED.account_type,
           repository_selection = EXCLUDED.repository_selection, suspended_at = EXCLUDED.suspended_at, updated_at = now()`,
        [id, accountLogin, accountType || null, repositorySelection || null, suspendedAt]);
    },
    async setInstallationSuspended(id, suspendedAt) { await db.query('UPDATE installations SET suspended_at = $1, updated_at = now() WHERE id = $2', [suspendedAt, id]); },
    async removeInstallation(id) { await db.query('DELETE FROM installations WHERE id = $1', [id]); },

    // ----- dashboard numbers ----------------------------------------------------------
    async stats({ userId } = {}) {
      const runs = userId
        ? await db.query('SELECT status, mode, risk_score FROM analysis_runs WHERE user_id = $1', [userId])
        : await db.query('SELECT status, mode, risk_score FROM analysis_runs');
      const sev = userId
        ? await db.query(
          `SELECT f.severity AS severity, COUNT(*) AS c FROM findings f
           JOIN analysis_runs a ON a.id = f.analysis_id
           WHERE f.review_status <> 'dismissed' AND a.user_id = $1 GROUP BY f.severity`, [userId])
        : await db.query(
          `SELECT f.severity AS severity, COUNT(*) AS c FROM findings f
           JOIN analysis_runs a ON a.id = f.analysis_id
           WHERE f.review_status <> 'dismissed' GROUP BY f.severity`);
      const scores = runs.rows.filter((r) => r.risk_score !== null).map((r) => Number(r.risk_score));
      const byStatus = {};
      for (const r of runs.rows) byStatus[r.status] = (byStatus[r.status] || 0) + 1;
      return {
        analyses: runs.rows.length,
        byStatus,
        demoAnalyses: runs.rows.filter((r) => r.mode === 'demo').length,
        averageRiskScore: scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null,
        findingsBySeverity: Object.fromEntries(sev.rows.map((r) => [r.severity, asNumber(r.c)])),
      };
    },
  };
}
