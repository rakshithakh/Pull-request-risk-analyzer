import { SEVERITIES } from './format.js';

// Findings that count towards the score: not dismissed and not a false positive.
export const isActive = (f) => f.reviewStatus !== 'dismissed' && f.verificationStatus !== 'false_positive';

export function filterFindings(findings, { severity = '', verification = '', review = '', q = '' } = {}) {
  const needle = q.trim().toLowerCase();
  return findings.filter((f) => {
    if (severity && f.severity !== severity) return false;
    if (verification && f.verificationStatus !== verification) return false;
    if (review && f.reviewStatus !== review) return false;
    if (needle && !`${f.title} ${f.path} ${f.category} ${f.key}`.toLowerCase().includes(needle)) return false;
    return true;
  });
}

export function countBy(findings, key, order) {
  const counts = Object.fromEntries(order.map((k) => [k, 0]));
  for (const f of findings) if (f[key] in counts) counts[f[key]] += 1;
  return counts;
}

export const severityCounts = (findings) => countBy(findings.filter(isActive), 'severity', SEVERITIES);
export const confidenceCounts = (findings) => countBy(findings.filter(isActive), 'confidence', ['high', 'medium', 'low']);
export const verificationCounts = (findings) => countBy(findings, 'verificationStatus', ['confirmed', 'likely', 'unverified', 'false_positive']);
