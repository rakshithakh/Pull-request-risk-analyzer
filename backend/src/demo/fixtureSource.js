// Fake "GitHub" built from local sample data. Used by demo mode and by the evaluation runner.
// The sample diffs are generated from whole-file snapshots: you list which line ranges
// are "added", and we build a real unified diff (with 3 lines of context) from that.

export function buildPatch(lines, ranges, context = 3) {
  const changed = new Set();
  for (const [a, b] of ranges) for (let i = a; i <= b; i += 1) changed.add(i);
  const sorted = [...changed].filter((i) => i >= 1 && i <= lines.length).sort((x, y) => x - y);
  if (sorted.length === 0) return '';
  const groups = [];
  let cur = null;
  for (const n of sorted) {
    if (cur && n - cur.end - 1 <= context * 2) cur.end = n;
    else { cur = { start: n, end: n }; groups.push(cur); }
  }
  const out = [];
  let addedBefore = 0;
  for (const g of groups) {
    const from = Math.max(1, g.start - context);
    const to = Math.min(lines.length, g.end + context);
    const body = [];
    let ctx = 0;
    let add = 0;
    for (let i = from; i <= to; i += 1) {
      if (changed.has(i)) { body.push('+' + lines[i - 1]); add += 1; } else { body.push(' ' + lines[i - 1]); ctx += 1; }
    }
    const oldStart = ctx === 0 ? from - addedBefore - 1 : from - addedBefore;
    out.push(`@@ -${Math.max(0, oldStart)},${ctx} +${from},${ctx + add} @@`, ...body);
    addedBefore += add;
  }
  return out.join('\n');
}

// Build a fixture object from a compact description.
// spec.files: [{ path, content, changed?: [[from, to]] }]  (no "changed" = the whole file is new)
export function defineFixture(spec) {
  const files = spec.files.map((f) => {
    const lines = f.content.replace(/\n$/, '').split('\n');
    const ranges = f.changed || [[1, lines.length]];
    const patch = buildPatch(lines, ranges);
    const additions = ranges.reduce((n, [a, b]) => n + (b - a + 1), 0);
    return { filename: f.path, status: f.changed ? 'modified' : 'added', additions, deletions: 0, patch, content: lines.join('\n') + '\n' };
  });
  // Sensible defaults so small fixtures only need to describe their files.
  const repo = spec.repo ?? { owner: 'sample-org', name: 'sample-repo' };
  const pr = { number: 1, title: spec.title ?? 'Sample pull request', author: 'sample-dev', baseRef: 'main', headRef: 'feature', headSha: 'a'.repeat(40), ...spec.pr };
  return { ...spec, repo, pr, githubFiles: files.map(({ content: _content, ...rest }) => rest), contents: new Map(files.map((f) => [f.filename, f.content])) };
}

export class FixtureSource {
  constructor(fixture) {
    this.fixture = fixture;
  }

  async getPullRequest() {
    const { pr, githubFiles } = this.fixture;
    return { state: 'open', draft: false, isPrivate: false, htmlUrl: null, changedFiles: githubFiles.length, ...pr };
  }

  async listFiles() {
    return { files: this.fixture.githubFiles, totalChangedFiles: this.fixture.githubFiles.length };
  }

  async getFileContent(_owner, _repo, path) {
    return this.fixture.contents.get(path) ?? null;
  }
}

// Find the 1-based line number of the first line containing `snippet` (used to write scripted findings).
export function lineOf(content, snippet) {
  const index = content.replace(/\n$/, '').split('\n').findIndex((l) => l.includes(snippet));
  if (index === -1) throw new Error(`lineOf: "${snippet}" not found`);
  return index + 1;
}
