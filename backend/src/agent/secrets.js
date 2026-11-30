// Secret detection and masking.
//
// Two jobs:
//  1. Find credentials that were added in a diff (used by the run_secret_scan tool).
//  2. MASK them before the text is stored, logged, or sent to the Gemini API, so the
//     analyzer itself never spreads a secret it found.
//
// Limitation: this is pattern matching, like tools such as gitleaks. It finds well-known
// formats and obvious "password = '...'" assignments. It cannot find every secret.

const PLACEHOLDER = /(example|placeholder|changeme|change_me|your[_-]|xxxx|dummy|sample|fake|<[^>\n]+>|\$\{|process\.env|import\.meta\.env|getenv|todo)/i;

export function shannonEntropy(text) {
  if (!text) return 0;
  const counts = new Map();
  for (const ch of text) counts.set(ch, (counts.get(ch) || 0) + 1);
  let h = 0;
  for (const n of counts.values()) {
    const p = n / text.length;
    h -= p * Math.log2(p);
  }
  return h;
}

export const SECRET_RULES = [
  { id: 'aws-access-key-id', label: 'AWS access key ID', regex: /\bAKIA[0-9A-Z]{16}\b/gd },
  { id: 'github-token', label: 'GitHub token', regex: /\b(?:gh[pousr]_[A-Za-z0-9]{36,255}|github_pat_[A-Za-z0-9_]{22,255})\b/gd },
  { id: 'google-api-key', label: 'Google API key', regex: /\bAIza[0-9A-Za-z_-]{35}\b/gd },
  { id: 'slack-token', label: 'Slack token', regex: /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/gd },
  { id: 'private-key', label: 'Private key block', regex: /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY(?: BLOCK)?-----/gd },
  { id: 'url-credentials', label: 'Credentials embedded in a URL', regex: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:@/'"`]+:[^\s@/'"`]{3,}@[^\s'"`]+/gid },
  {
    id: 'generic-secret-assignment',
    label: 'Hardcoded credential assignment',
    regex: /\b[\w.-]*(?:api[_-]?key|secret|token|passwd|password|private[_-]?key|auth)[\w.-]*\s*[:=]\s*(['"`])([^'"`\s]{8,})\1/gid,
    valueGroup: 2,
    needsEntropy: true,
  },
];

// Returns every secret-looking value on one line: [{ ruleId, label, start, end }].
// start/end mark the part that must be hidden.
export function findSecrets(line) {
  const text = String(line || '');
  const hits = [];
  for (const rule of SECRET_RULES) {
    rule.regex.lastIndex = 0;
    let m;
    while ((m = rule.regex.exec(text)) !== null) {
      if (m[0] === '') { rule.regex.lastIndex += 1; continue; }
      if (PLACEHOLDER.test(m[0])) continue;
      const [start, end] = rule.valueGroup ? m.indices[rule.valueGroup] : m.indices[0];
      const value = text.slice(start, end);
      if (rule.needsEntropy && (value.length < 8 || shannonEntropy(value) < 2.8 || /^(.)\1+$/.test(value))) continue;
      hits.push({ ruleId: rule.id, label: rule.label, start, end });
    }
  }
  return hits;
}

// Replace the secret part with a short marker. Keeps the surrounding code readable.
export function maskSecrets(line) {
  const text = String(line || '');
  const hits = findSecrets(text).sort((a, b) => b.start - a.start);
  let out = text;
  for (const h of hits) out = out.slice(0, h.start) + `[REDACTED:${h.ruleId}]` + out.slice(h.end);
  return out;
}

export function looksLikePlaceholder(text) {
  return PLACEHOLDER.test(String(text || ''));
}
