import { createHash } from 'node:crypto';

export const sha256 = (text) => createHash('sha256').update(text).digest('hex');

// A finding's ID is built from WHAT it is about (repo, file, category, the code line),
// not from when it was found. Re-analysing the same code gives the same ID.
export function stableFindingKey({ repo, path, category, lineText }) {
  const normalized = (lineText || '').replace(/\s+/g, ' ').trim().toLowerCase();
  return 'F-' + sha256(`${repo}|${path}|${category}|${normalized}`).slice(0, 10);
}
