// Small hand-written validators. Each one checks a value and returns the cleaned value,
// or throws a 400 error that names the bad field.
import { badRequest } from './errors.js';

export function requireObject(value, name = 'body') {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw badRequest(`${name} must be a JSON object`, { field: name });
  }
  return value;
}

export function str(value, name, { min = 1, max = 500, pattern, optional = false } = {}) {
  if ((value === undefined || value === null || value === '') && optional) return undefined;
  if (typeof value !== 'string') throw badRequest(`${name} must be a string`, { field: name });
  const v = value.trim();
  if (v.length < min || v.length > max) {
    throw badRequest(`${name} must be between ${min} and ${max} characters`, { field: name });
  }
  if (pattern && !pattern.test(v)) throw badRequest(`${name} has an invalid format`, { field: name });
  return v;
}

export function int(value, name, { min = 0, max = Number.MAX_SAFE_INTEGER, optional = false } = {}) {
  if ((value === undefined || value === null || value === '') && optional) return undefined;
  const n = typeof value === 'string' && /^-?\d+$/.test(value) ? Number(value) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw badRequest(`${name} must be an integer between ${min} and ${max}`, { field: name });
  }
  return n;
}

export function oneOf(value, name, allowed, { optional = false } = {}) {
  if ((value === undefined || value === null || value === '') && optional) return undefined;
  if (!allowed.includes(value)) throw badRequest(`${name} must be one of: ${allowed.join(', ')}`, { field: name });
  return value;
}

export function boolean(value, name, { optional = false } = {}) {
  if ((value === undefined || value === null) && optional) return undefined;
  if (typeof value !== 'boolean') throw badRequest(`${name} must be true or false`, { field: name });
  return value;
}

export function stringArray(value, name, { max = 100, itemMax = 200 } = {}) {
  if (!Array.isArray(value) || value.length > max) {
    throw badRequest(`${name} must be an array with at most ${max} items`, { field: name });
  }
  return value.map((item, i) => str(item, `${name}[${i}]`, { max: itemMax }));
}

// GitHub names: letters, digits, dot, dash, underscore. This also blocks path tricks like "../".
// Also rejects "." and ".." (they are valid characters but never valid GitHub names).
export const GITHUB_NAME = /^(?!\.{1,2}$)[A-Za-z0-9_.-]{1,100}$/;
export const SAFE_REPO_PATH = /^[^\0\\]{1,500}$/;
