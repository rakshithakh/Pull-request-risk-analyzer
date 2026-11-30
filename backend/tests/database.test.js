import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readdir } from 'node:fs/promises';
import { DEFAULT_MIGRATIONS_DIR, runMigrations, splitSql } from '../src/database/migrate.js';
import { createTestEnv } from './helpers.js';

const finding = (key, over = {}) => ({ key, title: 't', severity: 'high', confidence: 'high', category: 'injection', path: 'a.js', lineStart: 1, lineEnd: 1, evidence: [{ type: 'diff', text: 'x' }], explanation: 'e', impact: 'i', recommendation: 'r', verificationStatus: 'confirmed', source: 'tool', tools: ['run_eslint'], ...over });

async function seed(t) {
  const repo = await t.store.upsertRepository({ owner: 'acme', name: 'api' });
  const pr = await t.store.upsertPullRequest({ repositoryId: repo.id, number: 3, title: 'T', headSha: 'abc' });
  const id = await t.store.createAnalysis({ pullRequestId: pr.id, headSha: 'abc', mode: 'live' });
  return { repo, pr, id };
}

test('migrations are repeatable and create every table', async () => {
  const t = await createTestEnv();
  assert.deepEqual(await runMigrations(t.db, DEFAULT_MIGRATIONS_DIR), [], 'running again changes nothing');
  for (const table of ['repositories', 'pull_requests', 'analysis_runs', 'agent_steps', 'tool_executions', 'findings', 'review_decisions', 'published_reviews', 'schema_migrations']) {
    await t.db.query(`SELECT 1 FROM ${table} LIMIT 1`);
  }
  const files = (await readdir(DEFAULT_MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql'));
  assert.equal((await t.db.query('SELECT name FROM schema_migrations')).rows.length, files.length);
  assert.ok(splitSql('-- comment\nCREATE TABLE a (x INT);\nCREATE TABLE b (y INT);\n').length === 2);
  await t.close();
});

test('uniqueness: repositories, pull requests and finding keys cannot be duplicated', async () => {
  const t = await createTestEnv();
  const { repo, pr, id } = await seed(t);
  assert.equal((await t.store.upsertRepository({ owner: 'acme', name: 'api', defaultBranch: 'main' })).id, repo.id, 'upsert returns the same row');
  assert.equal((await t.store.upsertPullRequest({ repositoryId: repo.id, number: 3, title: 'New title', headSha: 'def' })).id, pr.id);
  await t.store.insertFindings(id, [finding('F-1')]);
  await assert.rejects(t.store.insertFindings(id, [finding('F-1')]));
  assert.equal((await t.store.listFindings(id)).length, 1, 'the failed batch left nothing behind (transaction)');
  await t.close();
});

test('constraints reject impossible values', async () => {
  const t = await createTestEnv();
  const { id } = await seed(t);
  await assert.rejects(t.store.insertFindings(id, [finding('F-2', { severity: 'catastrophic' })]));
  await assert.rejects(t.store.insertFindings(id, [finding('F-3', { verificationStatus: 'proven' })]));
  await assert.rejects(t.db.query("UPDATE analysis_runs SET status = 'exploded' WHERE id = $1", [id]));
  await assert.rejects(t.store.updateAnalysis(id, { notAColumn: 1 }), /unknown field/);
  await t.close();
});

test('deleting a repository removes everything that belongs to it', async () => {
  const t = await createTestEnv();
  const { repo, id } = await seed(t);
  await t.store.insertFindings(id, [finding('F-9')]);
  await t.store.insertStep({ analysisId: id, seq: 1, kind: 'state', name: 'x', status: 'ok' });
  await t.store.insertToolExecution({ analysisId: id, seq: 1, iteration: 0, toolName: 'run_eslint', origin: 'baseline', status: 'ok' });
  await t.db.query('DELETE FROM repositories WHERE id = $1', [repo.id]);
  for (const table of ['pull_requests', 'analysis_runs', 'findings', 'agent_steps', 'tool_executions']) {
    assert.equal((await t.db.query(`SELECT COUNT(*) AS c FROM ${table}`)).rows[0].c.toString(), '0', table);
  }
  await t.close();
});

test('JSON columns round-trip and review decisions keep a history', async () => {
  const t = await createTestEnv();
  const { id } = await seed(t);
  await t.store.updateAnalysis(id, { incompleteReasons: ['a', 'b'], riskBreakdown: { x: { y: 1 } }, metadata: { stopReason: 'done' } });
  const a = await t.store.getAnalysis(id);
  assert.deepEqual([a.incompleteReasons, a.riskBreakdown, a.metadata], [['a', 'b'], { x: { y: 1 } }, { stopReason: 'done' }]);
  await t.store.insertFindings(id, [finding('F-5')]);
  const [f] = await t.store.listFindings(id);
  await t.store.setFindingReview(f.id, { reviewStatus: 'approved', note: 'n1', decidedBy: 'me' });
  await t.store.setFindingReview(f.id, { reviewStatus: 'dismissed', note: 'n2', decidedBy: 'me' });
  assert.deepEqual((await t.store.listDecisions(f.id)).map((d) => d.decision), ['approved', 'dismissed']);
  assert.equal((await t.store.getFinding(f.id)).reviewStatus, 'dismissed');
  assert.equal(await t.store.setFindingReview('00000000-0000-4000-8000-000000000000', { reviewStatus: 'approved' }), null);
  await t.close();
});
