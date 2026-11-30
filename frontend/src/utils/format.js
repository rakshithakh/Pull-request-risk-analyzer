export const SEVERITIES = ['critical', 'high', 'medium', 'low', 'informational'];
export const VERIFICATIONS = ['confirmed', 'likely', 'unverified', 'false_positive'];

export const SEVERITY_LABEL = { critical: 'Critical', high: 'High', medium: 'Medium', low: 'Low', informational: 'Info' };
export const VERIFICATION_LABEL = { confirmed: 'Confirmed', likely: 'Likely', unverified: 'Unverified', false_positive: 'False positive' };
export const CATEGORY_LABEL = {
  injection: 'Injection', secrets: 'Secrets', authn_authz: 'Auth', input_validation: 'Input validation', error_handling: 'Error handling',
  logic_bug: 'Logic bug', null_handling: 'Null handling', data_access: 'Data access', crypto: 'Crypto', regression: 'Regression',
  prompt_injection: 'Prompt injection', other: 'Other',
};

export const FINISHED = ['completed', 'partial', 'failed'];
export const isFinished = (status) => FINISHED.includes(status);

export function formatDate(iso) {
  if (!iso) return '–';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return '–';
  const seconds = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86400)} d ago`;
}

export function formatDuration(ms) {
  if (ms === null || ms === undefined) return '–';
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export const shortSha = (sha) => (sha || '').slice(0, 7);
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
export const lineLabel = (f) => (f.lineStart ? (f.lineEnd && f.lineEnd !== f.lineStart ? `${f.lineStart}-${f.lineEnd}` : `${f.lineStart}`) : '');
