// Optional: Semgrep, used only if SEMGREP_PATH and SEMGREP_CONFIG are set.
// We write the changed files into a fresh temp folder and run Semgrep on that folder.
// Semgrep analyses code, it does not run it. Check the license of the rule set you choose.
import { execFile } from 'node:child_process';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { maskSecrets } from '../secrets.js';
import { ToolRunError, analyzableFiles, asObject, rejectUnknownKeys, toolFinding } from './toolUtils.js';

const SEVERITY = { ERROR: 'high', WARNING: 'medium', INFO: 'low' };

export const runSemgrep = {
  name: 'run_semgrep',
  description: 'Runs the Semgrep security scanner with the configured rule set on the changed files.',
  modelCallable: false,
  parameters: { type: 'object', properties: {} },
  validate(args) { rejectUnknownKeys(asObject(args), []); return {}; },
  async run(_args, ctx) {
    const { semgrepPath, semgrepConfig } = ctx.config.tools;
    const dir = await mkdtemp(path.join(os.tmpdir(), 'prr-semgrep-'));
    try {
      const files = [];
      for (const f of analyzableFiles(ctx)) {
        const content = await ctx.getFileContent(f.path);
        if (content === null) continue;
        const target = path.resolve(dir, f.path);
        if (!target.startsWith(dir + path.sep)) continue; // never write outside the temp folder
        await mkdir(path.dirname(target), { recursive: true });
        await writeFile(target, content);
        files.push(f.path);
      }
      if (files.length === 0) return { summary: 'no files to scan', data: { scanned: 0 }, findings: [] };

      const stdout = await new Promise((resolve, reject) => {
        execFile(semgrepPath, ['--json', '--quiet', '--metrics=off', '--config', semgrepConfig, '--timeout', '10', dir],
          { timeout: ctx.config.agent.toolTimeoutMs, killSignal: 'SIGKILL', maxBuffer: 5_000_000, env: { PATH: process.env.PATH || '', HOME: dir }, shell: false },
          (err, out) => {
            if (err && !out) reject(new ToolRunError(err.killed ? 'Semgrep timed out' : `Semgrep failed: ${String(err.message).slice(0, 200)}`, err.killed ? 'timeout' : 'error'));
            else resolve(out);
          });
      });
      let parsed;
      try { parsed = JSON.parse(stdout); } catch { throw new ToolRunError('Semgrep returned invalid JSON'); }

      const findings = [];
      for (const r of parsed.results || []) {
        const rel = path.relative(dir, r.path);
        const file = ctx.files.get(rel);
        const text = file?.added.get(r.start?.line);
        if (!file || text === undefined) continue; // only changed lines
        const level = r.extra?.severity;
        findings.push(toolFinding({ tool: 'run_semgrep', ruleId: String(r.check_id || 'semgrep').slice(0, 120), file, line: r.start.line,
          category: /inject|xss|sqli|command/i.test(r.check_id) ? 'injection' : 'other', severity: SEVERITY[level] || 'medium', confidence: 'medium',
          title: String(r.extra?.message || r.check_id).slice(0, 150), explanation: String(r.extra?.message || 'Reported by Semgrep.').slice(0, 600),
          impact: 'See the Semgrep rule for details.', recommendation: 'Review the rule documentation and fix the flagged code.',
          suggestedFix: null, lineText: maskSecrets(text) }));
      }
      return { summary: `${findings.length} Semgrep finding(s) on changed lines`, data: { scanned: files.length, hits: findings.map((f) => ({ path: f.path, line: f.line, ruleId: f.ruleId })) }, findings };
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  },
};
