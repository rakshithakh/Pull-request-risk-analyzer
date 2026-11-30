// Everything about unified diffs (the "patch" text GitHub gives us for each changed file).
// A review comment can only point at lines that appear in the diff, so we parse it carefully.

const HUNK_HEADER = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;

// Turn patch text into hunks. Each line knows its kind ('+' added, '-' removed, ' ' context)
// and its line number in the OLD and NEW version of the file.
export function parsePatch(patch) {
  const hunks = [];
  let current = null;
  let oldLine = 0;
  let newLine = 0;
  const rows = String(patch || '').split('\n');
  rows.forEach((row, index) => {
    const header = HUNK_HEADER.exec(row);
    if (header) {
      current = { header: row, lines: [] };
      hunks.push(current);
      oldLine = Number(header[1]);
      newLine = Number(header[2]);
      return;
    }
    if (!current || row.startsWith('\\')) return; // "\ No newline at end of file"
    if (row.startsWith('+')) {
      current.lines.push({ kind: '+', oldLine: null, newLine, text: row.slice(1) });
      newLine += 1;
    } else if (row.startsWith('-')) {
      current.lines.push({ kind: '-', oldLine, newLine: null, text: row.slice(1) });
      oldLine += 1;
    } else {
      if (row === '' && index === rows.length - 1) return; // trailing newline
      current.lines.push({ kind: ' ', oldLine, newLine, text: row.slice(1) });
      oldLine += 1;
      newLine += 1;
    }
  });
  return hunks;
}

// Map of "new file line number" -> text, for added lines only. These are the only lines
// a finding is allowed to point at.
export function addedLines(hunks) {
  const map = new Map();
  for (const hunk of hunks) {
    for (const line of hunk.lines) if (line.kind === '+') map.set(line.newLine, line.text);
  }
  return map;
}

// Lines that are visible in the diff on the new side (added or context). GitHub accepts
// review comments on these.
export function visibleNewLines(hunks) {
  const set = new Set();
  for (const hunk of hunks) for (const line of hunk.lines) if (line.newLine !== null) set.add(line.newLine);
  return set;
}

export const normalizeText = (text) => String(text || '').replace(/\s+/g, ' ').trim().toLowerCase();

// Render a patch with explicit line numbers so a model (or a person) can quote exact lines.
export function numberedPatch(patch, { startLine, endLine, maxChars = 20000 } = {}) {
  const out = [];
  let size = 0;
  let truncated = false;
  for (const hunk of parsePatch(patch)) {
    const rows = [];
    for (const line of hunk.lines) {
      const n = line.newLine;
      if (startLine && n !== null && n < startLine) continue;
      if (endLine && n !== null && n > endLine) continue;
      rows.push(line.kind === '-' ? `      - ${line.text}` : `L${String(n).padEnd(5)}${line.kind} ${line.text}`);
    }
    if (rows.length === 0) continue;
    const block = [hunk.header, ...rows].join('\n');
    if (size + block.length > maxChars) {
      truncated = true;
      break;
    }
    out.push(block);
    size += block.length + 1;
  }
  return { text: out.join('\n'), truncated };
}

// The model must quote the code it is talking about ("evidence"). This checks the quote
// against the real added lines:
//  - quote found on the claimed line      -> keep that line
//  - quote found on exactly one other line -> move the finding to that line
//  - anything else                         -> no valid anchor (finding is rejected)
export function resolveAnchor({ evidence, line }, added) {
  const quote = normalizeText(evidence);
  if (quote.length < 3) return null;
  const claimed = added.get(line);
  if (claimed !== undefined && normalizeText(claimed).includes(quote)) return { line, relocated: false };
  const matches = [];
  for (const [n, text] of added) if (normalizeText(text).includes(quote)) matches.push(n);
  return matches.length === 1 ? { line: matches[0], relocated: true } : null;
}

// ----- file classification -------------------------------------------------------------
const SKIP_SUFFIXES = ['.min.js', '.min.css', '.map', '.lock', '.svg', '.png', '.jpg', '.jpeg', '.gif', '.ico',
  '.pdf', '.woff', '.woff2', '.snap', '.zip', '.gz'];
const SKIP_NAMES = new Set(['package-lock.json', 'yarn.lock', 'pnpm-lock.yaml']);
const SKIP_DIRS = ['node_modules/', 'vendor/', 'dist/', 'build/', 'coverage/', '.git/'];

export function isSkippedPath(path) {
  const name = path.split('/').pop();
  if (SKIP_NAMES.has(name) || SKIP_SUFFIXES.some((s) => path.endsWith(s))) return true;
  const padded = '/' + path;
  return SKIP_DIRS.some((d) => padded.includes('/' + d));
}

export function languageOf(path) {
  const lower = path.toLowerCase();
  if (/\.(jsx?|mjs|cjs)$/.test(lower)) return lower.endsWith('x') ? 'jsx' : 'javascript';
  if (/\.tsx?$/.test(lower)) return lower.endsWith('x') ? 'tsx' : 'typescript';
  return null;
}

export const SENSITIVE_PATH = /(^|\/)(auth|login|session|password|token|crypto|payment|billing|admin|permissions?|middleware|\.env|config|migrations?)([./_-]|$)/i;
