// Ingestion: turns "owner/repo#number" into a PrContext the agent can work with.
// "Source" is anything with getPullRequest / listFiles / getFileContent (the GitHub client,
// or the demo fixture source). Being honest about incomplete diffs happens here.
import { addedLines, isSkippedPath, languageOf, parsePatch } from '../utils/diff.js';

export async function ingest(source, { owner, repo, number, installationId }, config) {
  const pr = await source.getPullRequest(owner, repo, number, { installationId });
  const listing = await source.listFiles(owner, repo, number, { maxFiles: config.limits.maxFiles + 40, expectedTotal: pr.changedFiles, installationId });
  const reasons = [];

  if (listing.totalChangedFiles > listing.files.length) {
    reasons.push(`GitHub listed ${listing.files.length} of ${listing.totalChangedFiles} changed files.`);
  }

  const files = new Map();
  let patchChars = 0;
  let analyzedCount = 0;
  let noPatch = 0;
  let tooLarge = 0;
  let overCap = 0;
  for (const raw of listing.files) {
    const file = {
      path: raw.filename, status: raw.status, additions: raw.additions ?? 0, deletions: raw.deletions ?? 0,
      patch: null, hunks: [], added: new Map(), language: languageOf(raw.filename), skipReason: null,
    };
    if (isSkippedPath(raw.filename)) {
      file.skipReason = 'ignored (generated, vendored or binary type)';
    } else if (raw.status === 'removed') {
      file.skipReason = 'file was deleted';
    } else if (!raw.patch) {
      file.skipReason = 'GitHub provided no diff (binary or very large)';
      noPatch += 1;
    } else if (raw.patch.length > config.limits.maxPatchCharsPerFile) {
      file.skipReason = 'diff too large to analyze safely';
      tooLarge += 1;
    } else if (analyzedCount >= config.limits.maxFiles) {
      file.skipReason = 'file limit reached';
      overCap += 1;
    } else if (patchChars + raw.patch.length > config.limits.maxTotalPatchChars) {
      file.skipReason = 'total diff size limit reached';
      overCap += 1;
    } else {
      file.patch = raw.patch;
      file.hunks = parsePatch(raw.patch);
      file.added = addedLines(file.hunks);
      patchChars += raw.patch.length;
      analyzedCount += 1;
    }
    files.set(file.path, file);
  }
  if (noPatch) reasons.push(`${noPatch} file(s) had no diff from GitHub (binary or too large) and were not analyzed.`);
  if (tooLarge) reasons.push(`${tooLarge} file(s) had a diff larger than ${config.limits.maxPatchCharsPerFile} characters and were not analyzed.`);
  if (overCap) reasons.push(`${overCap} file(s) were not analyzed because of the file/size limits.`);

  // Fetch file contents lazily, once per file, and only for changed files.
  const cache = new Map();
  const getFileContent = (path) => {
    if (!cache.has(path)) {
      const file = files.get(path);
      cache.set(path, !file || file.status === 'removed'
        ? Promise.resolve(null)
        : Promise.resolve(source.getFileContent(owner, repo, path, pr.headSha, { maxBytes: config.limits.maxFileContentBytes, installationId }))
          .catch(() => null));
    }
    return cache.get(path);
  };

  return {
    repo: { owner, name: repo, fullName: `${owner}/${repo}` },
    pr, files,
    completeness: { incomplete: reasons.length > 0, reasons },
    getFileContent,
  };
}
