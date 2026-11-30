// The risk score. It is a HEURISTIC that turns findings into one number from 0 to 100.
// It is NOT a probability of a breach. The same findings always give the same score.
//
//   points(finding) = severityPoints x verificationFactor x confidenceFactor x impactMultiplier
//   score           = round( 100 x (1 - e^( -sum of points / 60 )) )
//
// The curve means the first serious finding moves the score a lot, and piling on more
// findings has diminishing effect, so the score never passes 100.
import { SENSITIVE_PATH } from '../utils/diff.js';

export const RISK_MODEL = Object.freeze({
  severityPoints: { critical: 40, high: 20, medium: 8, low: 3, informational: 0.5 },
  verificationFactor: { confirmed: 1, likely: 0.7, unverified: 0.35, false_positive: 0 },
  confidenceFactor: { high: 1, medium: 0.75, low: 0.5 },
  highImpactCategories: ['injection', 'secrets', 'authn_authz'],
  highImpactMultiplier: 1.25,
  sensitivePathMultiplier: 1.15,
  maxMultiplier: 1.4,
  scale: 60,
  categories: [
    { name: 'low', min: 0, max: 19 },
    { name: 'moderate', min: 20, max: 44 },
    { name: 'high', min: 45, max: 69 },
    { name: 'critical', min: 70, max: 100 },
  ],
});

export function riskCategory(score) {
  return RISK_MODEL.categories.find((c) => score >= c.min && score <= c.max).name;
}

export function findingPoints(f) {
  const m = RISK_MODEL;
  let multiplier = 1;
  if (m.highImpactCategories.includes(f.category)) multiplier *= m.highImpactMultiplier;
  if (SENSITIVE_PATH.test(f.path)) multiplier *= m.sensitivePathMultiplier;
  multiplier = Math.min(multiplier, m.maxMultiplier);
  return (m.severityPoints[f.severity] ?? 0) * (m.verificationFactor[f.verificationStatus] ?? 0)
    * (m.confidenceFactor[f.confidence] ?? 0) * multiplier;
}

// findings: [{ severity, confidence, verificationStatus, category, path, title, reviewStatus? }]
export function computeRisk(findings, { incomplete = false } = {}) {
  const counted = findings.filter((f) => f.reviewStatus !== 'dismissed' && f.verificationStatus !== 'false_positive');
  const bySeverity = Object.fromEntries(Object.keys(RISK_MODEL.severityPoints).map((s) => [s, 0]));
  const byConfidence = { high: 0, medium: 0, low: 0 };
  const byVerification = { confirmed: 0, likely: 0, unverified: 0, false_positive: 0 };
  const filePoints = new Map();
  const scored = [];
  let total = 0;
  for (const f of counted) {
    const points = findingPoints(f);
    total += points;
    bySeverity[f.severity] += 1;
    byConfidence[f.confidence] += 1;
    scored.push({ title: f.title, path: f.path, severity: f.severity, verificationStatus: f.verificationStatus, points: round1(points) });
    filePoints.set(f.path, (filePoints.get(f.path) || 0) + points);
  }
  for (const f of findings) byVerification[f.verificationStatus] += 1;

  const score = Math.round(100 * (1 - Math.exp(-total / RISK_MODEL.scale)));
  const category = riskCategory(score);
  const topFiles = [...filePoints.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)
    .map(([path, points]) => ({ path, points: round1(points) }));
  const reasons = scored.sort((a, b) => b.points - a.points).slice(0, 5)
    .map((s) => `${s.severity} (${s.verificationStatus}): ${s.title} in ${s.path} adds ${s.points} points`);
  if (counted.length === 0) reasons.push('No active findings, so no points were added.');
  const excluded = findings.length - counted.length;
  if (excluded > 0) reasons.push(`${excluded} finding(s) were dismissed or marked false positive and are not counted.`);
  if (incomplete) reasons.push('The diff was incomplete, so the real risk may be higher than this score.');

  return { score, category, breakdown: { totalPoints: round1(total), bySeverity, byConfidence, byVerification, topFiles, reasons, incomplete } };
}

const round1 = (n) => Math.round(n * 10) / 10;
