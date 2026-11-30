// Colours and wording that go with each risk category and severity.
export const CATEGORY_COLOR = { low: 'var(--ok)', moderate: 'var(--med)', high: 'var(--high)', critical: 'var(--crit)' };
export const SEVERITY_COLOR = { critical: 'var(--crit)', high: 'var(--high)', medium: 'var(--med)', low: 'var(--low)', informational: 'var(--info)' };
export const SEVERITY_TONE = { critical: 'crit', high: 'high', medium: 'med', low: 'low', informational: 'info' };
export const categoryOf = (score) => (score >= 70 ? 'critical' : score >= 45 ? 'high' : score >= 20 ? 'moderate' : 'low');
