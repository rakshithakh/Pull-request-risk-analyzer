import { spawn } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { maskSecrets } from '../secrets.js';
import { RULE_META } from './eslintRules.js';
import { ToolRunError, analyzableFiles, argPath, asObject, rejectUnknownKeys, requireChangedFile, toolFinding, ToolArgError } from './toolUtils.js';
import { languageOf } from '../../utils/diff.js';

const RUNNER = path.join(path.dirname(fileURLToPath(import.meta.url)), 'eslintRunner.js');
const MAX_FILES = 25;
const MAX_PAYLOAD_BYTES = 1_500_000;

// Run ESLint in a child process with: no shell, an empty environment (so no API keys can leak),
// a memory limit and a hard timeout. A hostile file can crash or hang that process, not ours.
export function runEslintIsolated(files, { timeoutMs = 20000, memoryMb = 192, runner = RUNNER } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [`--max-old-space-size=${memoryMb}`, runner], {
      cwd: os.tmpdir(), env: { NODE_ENV: 'production' }, stdio: ['pipe', 'pipe', 'pipe'], shell: false,
      timeout: timeoutMs, killSignal: 'SIGKILL',
    });
    let out = '';
    let err = '';
    let tooBig = false;
    child.stdout.on('data', (d) => {
      out += d;
      if (out.length > 2_000_000) { tooBig = true; child.kill('SIGKILL'); }
    });
    child.stderr.on('data', (d) => { if (err.length < 2000) err += d; });
    child.on('error', (e) => reject(new ToolRunError(`Could not start ESLint: ${e.message}`)));
    child.on('close', (code, signal) => {
      if (signal === 'SIGKILL' || child.killed) {
        return reject(new ToolRunError(tooBig ? 'ESLint output was too large' : `ESLint timed out after ${timeoutMs} ms`, 'timeout'));
      }
      if (code !== 0) return reject(new ToolRunError(`ESLint failed: ${err.trim().slice(0, 300)}`));
      try { resolve(JSON.parse(out)); } catch { reject(new ToolRunError('ESLint returned invalid output')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(JSON.stringify({ files }));
  });
}

export const runEslint = {
  name: 'run_eslint',
  description: 'Runs ESLint (built-in bug and security rules) on the new version of changed JavaScript/TypeScript files.',
  modelCallable: false,
  parameters: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } } },
  validate(raw, ctx) {
    const args = asObject(raw);
    rejectUnknownKeys(args, ['paths']);
    if (args.paths === undefined) return {};
    if (!Array.isArray(args.paths) || args.paths.length > MAX_FILES) throw new ToolArgError(`paths must be an array of at most ${MAX_FILES} items`);
    return { paths: args.paths.map((p) => { const v = argPath(p); requireChangedFile(ctx, v); return v; }) };
  },
  async run(args, ctx) {
    let candidates = analyzableFiles(ctx).filter((f) => languageOf(f.path));
    if (args.paths) candidates = candidates.filter((f) => args.paths.includes(f.path));
    const skipped = [];
    if (candidates.length > MAX_FILES) { skipped.push({ reason: `only the first ${MAX_FILES} files are linted` }); candidates = candidates.slice(0, MAX_FILES); }

    const payload = [];
    let bytes = 0;
    for (const file of candidates) {
      const content = await ctx.getFileContent(file.path);
      if (content === null) { skipped.push({ path: file.path, reason: 'content not available' }); continue; }
      bytes += content.length;
      if (bytes > MAX_PAYLOAD_BYTES) { skipped.push({ path: file.path, reason: 'size limit reached' }); continue; }
      payload.push({ path: file.path, content });
    }
    if (payload.length === 0) return { summary: 'no JavaScript/TypeScript files to lint', data: { linted: 0, skipped }, findings: [] };

    const { results } = await runEslintIsolated(payload, { timeoutMs: ctx.config.agent.toolTimeoutMs, runner: ctx.eslintRunner });
    const findings = [];
    const parseErrors = [];
    let ignoredOutsideDiff = 0;
    for (const r of results) {
      const file = ctx.files.get(r.path);
      for (const msg of r.messages) {
        const text = file.added.get(msg.line);
        if (msg.fatal) { parseErrors.push({ path: r.path, line: msg.line, message: msg.message.slice(0, 200) }); }
        if (text === undefined) { ignoredOutsideDiff += 1; continue; } // only blame lines this PR added
        if (msg.fatal) {
          findings.push(toolFinding({ tool: 'run_eslint', ruleId: 'parse-error', file, line: msg.line, category: 'logic_bug', severity: 'high',
            confidence: languageOf(r.path).startsWith('t') ? 'medium' : 'high', title: 'Syntax error in changed code',
            explanation: `The file cannot be parsed: ${msg.message}`, impact: 'The file will fail to load or build.',
            recommendation: 'Fix the syntax error.', suggestedFix: null, lineText: maskSecrets(text) }));
          continue;
        }
        const meta = RULE_META[msg.ruleId];
        if (!meta) continue;
        findings.push(toolFinding({ tool: 'run_eslint', ruleId: msg.ruleId, file, line: msg.line, ...meta, suggestedFix: null, lineText: maskSecrets(text) }));
      }
    }
    return {
      summary: `${findings.length} finding(s) on changed lines in ${payload.length} file(s) (${ignoredOutsideDiff} older issue(s) ignored)`,
      data: { linted: payload.length, skipped, parseErrors, ignoredOutsideDiff, hits: findings.map((f) => ({ path: f.path, line: f.line, ruleId: f.ruleId, severity: f.severity })) },
      findings,
    };
  },
};
