// Read-only tools the model may call to investigate a pull request.
// None of them can reach outside the changed files of the PR, and none can write anything.
import { addedLines, normalizeText, numberedPatch, resolveAnchor } from '../../utils/diff.js';
import { maskSecrets } from '../secrets.js';
import { ToolArgError, ToolRunError, argLine, argPath, asObject, rejectUnknownKeys, requireChangedFile } from './toolUtils.js';

const maskText = (text) => String(text).split('\n').map(maskSecrets).join('\n');

export const listChangedFiles = {
  name: 'list_changed_files',
  description: 'List the files changed in this pull request with their status, size and whether a diff is available.',
  modelCallable: true,
  parameters: { type: 'object', properties: {} },
  validate(args) {
    rejectUnknownKeys(asObject(args), []);
    return {};
  },
  async run(_args, ctx) {
    const files = [...ctx.files.values()].map((f) => ({
      path: f.path, status: f.status, additions: f.additions, deletions: f.deletions,
      hasDiff: Boolean(f.patch), language: f.language, skipped: f.skipReason || null,
    }));
    return { summary: `${files.length} changed file(s)`, data: { files, completeness: ctx.completeness } };
  },
};

export const readDiff = {
  name: 'read_diff',
  description: 'Show the diff of one changed file with exact new-file line numbers (L<number>). Optionally restrict to a line range.',
  modelCallable: true,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path of a changed file' },
      startLine: { type: 'integer', description: 'First new-file line to show (optional)' },
      endLine: { type: 'integer', description: 'Last new-file line to show (optional)' },
    },
    required: ['path'],
  },
  validate(raw, ctx) {
    const args = asObject(raw);
    rejectUnknownKeys(args, ['path', 'startLine', 'endLine']);
    const path = argPath(args.path);
    requireChangedFile(ctx, path);
    const out = { path };
    if (args.startLine !== undefined) out.startLine = argLine(args.startLine, 'startLine');
    if (args.endLine !== undefined) out.endLine = argLine(args.endLine, 'endLine');
    if (out.startLine && out.endLine && out.endLine < out.startLine) throw new ToolArgError('endLine must be >= startLine');
    return out;
  },
  async run(args, ctx) {
    const file = ctx.files.get(args.path);
    if (!file.patch) throw new ToolRunError('GitHub did not provide a diff for this file (binary, generated or too large).');
    const { text, truncated } = numberedPatch(file.patch, { ...args, maxChars: 12000 });
    return {
      summary: `diff of ${args.path}${truncated ? ' (truncated)' : ''}`,
      data: { path: args.path, diff: maskText(text), truncated },
    };
  },
};

export const readFileContext = {
  name: 'read_file_context',
  description: 'Read up to 120 lines of the NEW version of a changed file, to see the code around a change. Lines added by the PR are marked with +.',
  modelCallable: true,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path of a changed file' },
      startLine: { type: 'integer', description: 'First line to read' },
      endLine: { type: 'integer', description: 'Last line to read (at most 119 lines after startLine)' },
    },
    required: ['path', 'startLine', 'endLine'],
  },
  validate(raw, ctx) {
    const args = asObject(raw);
    rejectUnknownKeys(args, ['path', 'startLine', 'endLine']);
    const path = argPath(args.path);
    requireChangedFile(ctx, path);
    const startLine = argLine(args.startLine, 'startLine');
    const endLine = argLine(args.endLine, 'endLine');
    if (endLine < startLine) throw new ToolArgError('endLine must be >= startLine');
    if (endLine - startLine > 119) throw new ToolArgError('You may read at most 120 lines at a time');
    return { path, startLine, endLine };
  },
  async run(args, ctx) {
    const content = await ctx.getFileContent(args.path);
    if (content === null) {
      throw new ToolRunError('The file content is not available (deleted, binary, too large, or could not be fetched).');
    }
    const lines = content.split('\n');
    const added = ctx.files.get(args.path).added;
    const rows = [];
    for (let n = args.startLine; n <= Math.min(args.endLine, lines.length); n += 1) {
      rows.push(`${String(n).padEnd(5)}${added.has(n) ? '+' : ' '} ${maskSecrets(lines[n - 1])}`);
    }
    return { summary: `lines ${args.startLine}-${args.endLine} of ${args.path}`, data: { path: args.path, code: rows.join('\n'), totalLines: lines.length } };
  },
};

export const searchContext = {
  name: 'search_context',
  description: 'Search (plain text, case-insensitive, not a regex) for a string inside the changed files of this pull request. Returns up to 20 matches with line numbers.',
  modelCallable: true,
  parameters: {
    type: 'object',
    properties: {
      query: { type: 'string', description: 'Text to look for, 3-100 characters' },
      path: { type: 'string', description: 'Limit the search to one changed file (optional)' },
    },
    required: ['query'],
  },
  validate(raw, ctx) {
    const args = asObject(raw);
    rejectUnknownKeys(args, ['query', 'path']);
    if (typeof args.query !== 'string' || args.query.length < 3 || args.query.length > 100) {
      throw new ToolArgError('query must be a string of 3-100 characters');
    }
    const out = { query: args.query };
    if (args.path !== undefined) {
      out.path = argPath(args.path);
      requireChangedFile(ctx, out.path);
    }
    return out;
  },
  async run(args, ctx) {
    const needle = args.query.toLowerCase();
    const targets = args.path ? [ctx.files.get(args.path)] : [...ctx.files.values()].filter((f) => f.patch && !f.skipReason).slice(0, 30);
    const matches = [];
    let searched = 0;
    for (const file of targets) {
      const content = await ctx.getFileContent(file.path);
      if (content === null) continue;
      searched += 1;
      const lines = content.split('\n');
      for (let i = 0; i < lines.length && matches.length < 20; i += 1) {
        if (lines[i].toLowerCase().includes(needle)) {
          matches.push({ path: file.path, line: i + 1, text: maskSecrets(lines[i]).trim().slice(0, 200), changedInPr: file.added.has(i + 1) });
        }
      }
      if (matches.length >= 20) break;
    }
    return {
      summary: `${matches.length} match(es) in ${searched} file(s)`,
      data: { matches, searchedFiles: searched, note: 'Only files changed in this pull request are searched.' },
    };
  },
};

export const verifyFinding = {
  name: 'verify_finding',
  description: 'Deterministic check of a suspected issue: confirms that the quoted code really appears on an ADDED line of the file (and at which line number). Always call this before reporting a finding.',
  modelCallable: true,
  parameters: {
    type: 'object',
    properties: {
      path: { type: 'string', description: 'Path of a changed file' },
      line: { type: 'integer', description: 'The line number you believe contains the code' },
      evidence: { type: 'string', description: 'A distinctive piece of the code on that line (at least 3 characters)' },
    },
    required: ['path', 'line', 'evidence'],
  },
  validate(raw) {
    const args = asObject(raw);
    rejectUnknownKeys(args, ['path', 'line', 'evidence']);
    if (typeof args.evidence !== 'string' || args.evidence.trim().length < 3 || args.evidence.length > 300) {
      throw new ToolArgError('evidence must be a string of 3-300 characters');
    }
    return { path: argPath(args.path), line: argLine(args.line, 'line'), evidence: args.evidence };
  },
  async run(args, ctx) {
    const file = ctx.files.get(args.path);
    if (!file) return { summary: 'not verified: file is not part of this pull request', data: { verified: false, reason: 'file_not_in_pr' } };
    const added = addedLines(file.hunks);
    const anchor = resolveAnchor(args, added);
    if (!anchor) {
      return { summary: 'not verified: the quoted code is not on an added line', data: { verified: false, reason: 'evidence_not_on_added_line' } };
    }
    const lineText = maskSecrets(added.get(anchor.line));
    return {
      summary: `verified at line ${anchor.line}${anchor.relocated ? ' (line number corrected)' : ''}`,
      data: { verified: true, line: anchor.line, relocated: anchor.relocated, lineText: lineText.trim(), matches: normalizeText(lineText).length > 0 },
    };
  },
};
