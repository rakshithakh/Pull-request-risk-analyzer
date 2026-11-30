// Request validation. Every value that comes from a client is checked here before it is used.
import { badRequest } from '../utils/errors.js';
import { GITHUB_NAME, boolean, int, oneOf, requireObject, str, stringArray } from '../utils/validate.js';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const SEVERITY_VALUES = ['critical', 'high', 'medium', 'low', 'informational'];

export function validateId(value, name = 'id') {
  if (typeof value !== 'string' || !UUID.test(value)) throw badRequest(`${name} must be a valid ID`, { field: name });
  return value.toLowerCase();
}

export function validateStartAnalysis(body) {
  const b = requireObject(body);
  return {
    owner: str(b.owner, 'owner', { max: 100, pattern: GITHUB_NAME }),
    repo: str(b.repo, 'repo', { max: 100, pattern: GITHUB_NAME }),
    number: int(b.number, 'number', { min: 1, max: 10_000_000 }),
    useAi: boolean(b.useAi, 'useAi', { optional: true }) ?? true,
    confirmPrivateRepoAi: boolean(b.confirmPrivateRepoAi, 'confirmPrivateRepoAi', { optional: true }) ?? false,
    ...(b.installationId === undefined || b.installationId === null ? {} : { installationId: int(b.installationId, 'installationId', { min: 1, max: Number.MAX_SAFE_INTEGER }) }),
  };
}

export function validateDemoStart(body) {
  const b = requireObject(body);
  return { fixtureId: str(b.fixtureId, 'fixtureId', { max: 60, pattern: /^[a-z0-9-]+$/ }) };
}

export function validateReviewFinding(body) {
  const b = requireObject(body);
  const out = {
    reviewStatus: oneOf(b.reviewStatus, 'reviewStatus', ['pending', 'approved', 'dismissed']),
    note: str(b.note, 'note', { min: 1, max: 1000, optional: true }),
    falsePositive: boolean(b.falsePositive, 'falsePositive', { optional: true }) ?? false,
  };
  return out;
}

export function validatePublish(body) {
  const b = requireObject(body ?? {});
  return {
    findingIds: b.findingIds === undefined ? undefined : stringArray(b.findingIds, 'findingIds', { max: 50, itemMax: 40 }).map((id) => validateId(id, 'findingIds[]')),
    confirm: boolean(b.confirm, 'confirm', { optional: true }) ?? false,
    dryRun: boolean(b.dryRun, 'dryRun', { optional: true }) ?? false,
  };
}

export function validatePagination(query) {
  return {
    page: int(query.page ?? '1', 'page', { min: 1, max: 100000 }),
    pageSize: int(query.pageSize ?? '20', 'pageSize', { min: 1, max: 100 }),
  };
}

export function validateListFilters(query) {
  return {
    ...validatePagination(query),
    repo: str(query.repo, 'repo', { max: 201, pattern: /^(?!\.{1,2}\/)(?!.*\/\.{1,2}$)[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, optional: true }),
    mode: oneOf(query.mode, 'mode', ['live', 'demo'], { optional: true }),
    status: oneOf(query.status, 'status', ['queued', 'running', 'completed', 'partial', 'failed'], { optional: true }),
  };
}

export function validateFindingFilters(query) {
  return {
    severity: oneOf(query.severity, 'severity', SEVERITY_VALUES, { optional: true }),
    verification: oneOf(query.verification, 'verification', ['confirmed', 'likely', 'unverified', 'false_positive'], { optional: true }),
    review: oneOf(query.review, 'review', ['pending', 'approved', 'dismissed'], { optional: true }),
    q: str(query.q, 'q', { max: 100, optional: true }),
  };
}

export function validateReportFormat(query) {
  return oneOf(query.format ?? 'markdown', 'format', ['markdown', 'json']);
}
