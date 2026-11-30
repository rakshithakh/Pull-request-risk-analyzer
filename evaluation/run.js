// Evaluation runner. Runs the real analysis pipeline on the sample PRs in ./fixtures and
// compares what it reports with the problems we planted (listed in each meta.json).
//
//   npm run eval                      (from backend/)  tools only: no AI, no API key, no cost
//   npm run eval:gemini               uses your GEMINI_API_KEY; sends the sample code to Gemini
//   npm run eval -- --check           fail if the tool-only numbers drop below the saved baseline
//   npm run eval -- --write-baseline  save the current tool-only numbers as the new baseline
//
// IMPORTANT: these numbers describe a SMALL, hand-made dataset written by the same person who
// wrote the tools. They are NOT a benchmark and do not predict performance on real code.
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../backend/src/config/env.js';
import { createContainer } from '../backend/src/container.js';
import { runMigrations } from '../backend/src/database/migrate.js';
import { createDatabase } from '../backend/src/database/pool.js';
import { FixtureSource, defineFixture } from '../backend/src/demo/fixtureSource.js';
import { GeminiProvider } from '../backend/src/integrations/gemini.js';
import { createLogger } from '../backend/src/utils/logger.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const mode = args.includes('--mode') ? args[args.indexOf('--mode') + 1] : 'tools';
if (!['tools', 'gemini'].includes(mode)) { console.error('--mode must be "tools" or "gemini"'); process.exit(2); }

// ---- load fixtures -------------------------------------------------------------------------
async function loadFixtures() {
  const out = [];
  for (const id of (await readdir(path.join(here, 'fixtures'))).sort()) {
    const dir = path.join(here, 'fixtures', id);
    const meta = JSON.parse(await readFile(path.join(dir, 'meta.json'), 'utf8'));
    const files = [];
    for (const f of meta.files) files.push({ path: f.path, content: await readFile(path.join(dir, 'files', f.path), 'utf8') });
    const fixture = defineFixture({ id, title: meta.title, repo: { owner: 'eval', name: id }, pr: { number: 1, title: meta.title }, files });
    // Turn "snippet" into an exact path + line number.
    const expected = meta.expected.map((e) => {
      for (const f of files) {
        const idx = f.content.split('\n').findIndex((l) => l.includes(e.snippet));
        if (idx !== -1) return { ...e, path: f.path, line: idx + 1 };
      }
      throw new Error(`${id}: snippet not found: ${e.snippet}`);
    });
    out.push({ id, meta, fixture, expected });
  }
  return out;
}

// A switchable fake GitHub: serves whichever fixture is current.
class FixtureGitHub {
  configured = true;
  method = 'fixtures';
  use(fixture) { this.source = new FixtureSource(fixture); }
  getPullRequest(...a) { return this.source.getPullRequest(...a); }
  listFiles(...a) { return this.source.listFiles(...a); }
  getFileContent(...a) { return this.source.getFileContent(...a); }
  async status() { return { configured: true, method: 'fixtures' }; }
}

// ---- scoring ---------------------------------------------------------------------------------
function match(expected, findings) {
  const used = new Set();
  const matched = [];
  const missed = [];
  for (const e of expected) {
    const tol = e.lineTolerance ?? 0;
    const hit = findings.find((f) => !used.has(f.id) && f.path === e.path && Math.abs(f.lineStart - e.line) <= tol && e.categories.includes(f.category));
    if (hit) { used.add(hit.id); matched.push({ expected: e, finding: hit }); } else missed.push(e);
  }
  return { matched, missed, extra: findings.filter((f) => !used.has(f.id)) };
}

const ratio = (a, b) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);

async function main() {
  const fixtures = await loadFixtures();
  const env = { NODE_ENV: 'test', DB_MODE: 'memory', LOG_LEVEL: 'error', RATE_LIMIT_PER_MIN: '100000', ANALYZE_RATE_LIMIT_PER_HOUR: '100000' };
  if (mode === 'gemini') {
    if (!process.env.GEMINI_API_KEY) { console.error('GEMINI_API_KEY is not set. Put it in backend/.env and run: npm run eval:gemini'); process.exit(2); }
    env.GEMINI_API_KEY = process.env.GEMINI_API_KEY;
    if (process.env.GEMINI_MODEL) env.GEMINI_MODEL = process.env.GEMINI_MODEL;
    console.log('NOTE: the sample code in ./fixtures will be sent to the Gemini API (this may use quota or cost money).\n');
  }
  const config = loadConfig(env);
  const logger = createLogger({ level: 'error', secrets: config.secrets });
  const db = await createDatabase(config, logger);
  await runMigrations(db, undefined, logger);
  const github = new FixtureGitHub();
  const container = createContainer({
    config, db, logger, github,
    createProvider: mode === 'gemini' ? () => new GeminiProvider({ apiKey: config.gemini.apiKey, model: config.gemini.model }) : () => null,
  });

  const perFixture = [];
  for (const f of fixtures) {
    github.use(f.fixture);
    const { analysisId } = await container.analysisService.startLive({ owner: 'eval', repo: f.id, number: 1, useAi: mode === 'gemini' });
    await container.analysisService.idle();
    const analysis = await container.analysisService.getAnalysis(analysisId);
    const findings = await container.analysisService.listFindings(analysisId);
    perFixture.push({ id: f.id, status: analysis.status, llmUsed: analysis.llm.used, risk: analysis.risk?.score, expectedCount: f.expected.length,
      clean: f.expected.length === 0, ...match(f.expected, findings), findingCount: findings.length });
  }
  await db.close();

  // ---- aggregate -----------------------------------------------------------------------------
  const sum = (fn) => perFixture.reduce((n, p) => n + fn(p), 0);
  const tp = sum((p) => p.matched.length);
  const fn = sum((p) => p.missed.length);
  const fp = sum((p) => p.extra.length);
  const detectable = perFixture.flatMap((p) => [...p.matched.map((m) => m.expected), ...p.missed]).filter((e) => e.detectableByTools);
  const aiNeeded = perFixture.flatMap((p) => [...p.matched.map((m) => m.expected), ...p.missed]).filter((e) => !e.detectableByTools);
  const isMatched = (e) => perFixture.some((p) => p.matched.some((m) => m.expected === e));
  const clean = perFixture.filter((p) => p.clean);
  const categories = {};
  for (const p of perFixture) {
    for (const m of p.matched) { const c = m.expected.categories[0]; categories[c] ??= { tp: 0, fn: 0 }; categories[c].tp += 1; }
    for (const e of p.missed) { const c = e.categories[0]; categories[c] ??= { tp: 0, fn: 0 }; categories[c].fn += 1; }
  }
  const recall = ratio(tp, tp + fn);
  const precision = ratio(tp, tp + fp);
  const result = {
    mode, model: mode === 'gemini' ? config.gemini.model : null, generatedAt: new Date().toISOString(),
    dataset: { pullRequests: fixtures.length, cleanPullRequests: clean.length, plantedIssues: tp + fn },
    totals: { truePositives: tp, falseNegatives: fn, falsePositives: fp, findingsReported: sum((p) => p.findingCount) },
    recall, precision,
    f1: recall !== null && precision !== null && recall + precision > 0 ? Math.round((2 * recall * precision) / (recall + precision) * 1000) / 1000 : null,
    recallOnToolDetectableIssues: ratio(detectable.filter(isMatched).length, detectable.length),
    recallOnIssuesNeedingReasoning: ratio(aiNeeded.filter(isMatched).length, aiNeeded.length),
    cleanPullRequestsWithFalseAlarms: `${clean.filter((p) => p.findingCount > 0).length}/${clean.length}`,
    falsePositivesPerCleanPullRequest: clean.length ? Math.round((sum((p) => (p.clean ? p.findingCount : 0)) / clean.length) * 100) / 100 : null,
    byCategory: Object.fromEntries(Object.entries(categories).map(([c, v]) => [c, { ...v, recall: ratio(v.tp, v.tp + v.fn) }])),
    perFixture: perFixture.map((p) => ({
      id: p.id, status: p.status, planted: p.expectedCount, found: p.matched.length, risk: p.risk,
      missed: p.missed.map((e) => `${e.path}:${e.line} ${e.note}${e.detectableByTools ? '' : ' (needs reasoning)'}`),
      extra: p.extra.map((f) => `${f.path}:${f.lineStart} ${f.title}`),
    })),
    caveats: ['Small hand-made dataset written by the author of the tools: results are optimistic and are not a benchmark.',
      'Findings that are real but were not planted count as false positives, so precision can be understated, especially with an AI model.',
      mode === 'tools' ? 'Tools-only mode: issues that need reasoning are expected to be missed.' : 'AI output varies between runs. Repeat several times before trusting a number.'],
  };

  // ---- print -----------------------------------------------------------------------------------
  const pct = (x) => (x === null ? 'n/a' : `${Math.round(x * 100)}%`);
  console.log(`Evaluation (${mode}${result.model ? `, ${result.model}` : ''}) on ${result.dataset.pullRequests} PRs, ${result.dataset.plantedIssues} planted issues\n`);
  console.log('PR'.padEnd(26) + 'planted'.padEnd(9) + 'found'.padEnd(7) + 'extra'.padEnd(7) + 'status');
  for (const p of result.perFixture) console.log(p.id.padEnd(26) + String(p.planted).padEnd(9) + String(p.found).padEnd(7) + String(p.extra.length).padEnd(7) + p.status);
  console.log(`\nrecall ${pct(recall)} | precision ${pct(precision)} | F1 ${result.f1 ?? 'n/a'}`);
  console.log(`recall on tool-detectable issues: ${pct(result.recallOnToolDetectableIssues)} | on issues needing reasoning: ${pct(result.recallOnIssuesNeedingReasoning)}`);
  console.log(`clean PRs with false alarms: ${result.cleanPullRequestsWithFalseAlarms} | false positives per clean PR: ${result.falsePositivesPerCleanPullRequest}`);
  for (const p of result.perFixture) {
    for (const m of p.missed) console.log(`  MISSED  ${p.id}: ${m}`);
    for (const x of p.extra) console.log(`  EXTRA   ${p.id}: ${x}`);
  }
  console.log(`\n${result.caveats.join('\n')}`);

  await mkdir(path.join(here, 'results'), { recursive: true });
  await writeFile(path.join(here, 'results', `latest-${mode}.json`), JSON.stringify(result, null, 2) + '\n');

  // ---- baseline ---------------------------------------------------------------------------------
  const baselinePath = path.join(here, 'expected-results', 'tools-baseline.json');
  if (mode === 'tools' && args.includes('--write-baseline')) {
    await mkdir(path.dirname(baselinePath), { recursive: true });
    const { perFixture: pf, generatedAt, ...summary } = result;
    await writeFile(baselinePath, JSON.stringify({ ...summary, perFixture: pf.map(({ id, planted, found, missed, extra }) => ({ id, planted, found, missed, extra })) }, null, 2) + '\n');
    console.log(`\nBaseline written to ${path.relative(process.cwd(), baselinePath)}`);
  }
  if (mode === 'tools' && args.includes('--check')) {
    const base = JSON.parse(await readFile(baselinePath, 'utf8'));
    const problems = [];
    if (result.recall < base.recall) problems.push(`recall dropped: ${result.recall} < ${base.recall}`);
    if (result.precision < base.precision) problems.push(`precision dropped: ${result.precision} < ${base.precision}`);
    if (result.totals.falsePositives > base.totals.falsePositives) problems.push(`false positives rose: ${result.totals.falsePositives} > ${base.totals.falsePositives}`);
    if (problems.length) { console.error(`\nREGRESSION:\n - ${problems.join('\n - ')}`); process.exit(1); }
    console.log('\nCheck passed: no regression against the saved baseline.');
  }
}

await main();
