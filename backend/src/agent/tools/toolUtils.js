// Helpers shared by all tools.

// Thrown when the arguments a tool was called with are not acceptable.
export class ToolArgError extends Error {
  constructor(message) {
    super(message);
    this.name = 'ToolArgError';
  }
}

// Thrown when a tool tried to run but failed (timeout, tool crashed, content unavailable...).
export class ToolRunError extends Error {
  constructor(message, kind = 'error') {
    super(message);
    this.name = 'ToolRunError';
    this.kind = kind; // 'error' | 'timeout'
  }
}

export function rejectUnknownKeys(args, allowed) {
  for (const key of Object.keys(args)) {
    if (!allowed.includes(key)) throw new ToolArgError(`Unknown argument "${key}". Allowed: ${allowed.join(', ') || 'none'}`);
  }
}

export function asObject(args) {
  if (args === undefined || args === null) return {};
  if (typeof args !== 'object' || Array.isArray(args)) throw new ToolArgError('Arguments must be an object');
  return args;
}

export function argPath(value, name = 'path') {
  if (typeof value !== 'string' || value.length === 0 || value.length > 500) throw new ToolArgError(`${name} must be a non-empty string`);
  if (value.includes('\0') || value.includes('\\') || value.split('/').includes('..') || value.startsWith('/')) {
    throw new ToolArgError(`${name} is not a valid repository path`);
  }
  return value;
}

export function argLine(value, name) {
  if (!Number.isInteger(value) || value < 1 || value > 1_000_000) throw new ToolArgError(`${name} must be a positive integer`);
  return value;
}

// A tool may only look at files that are part of this pull request.
export function requireChangedFile(ctx, path) {
  const file = ctx.files.get(path);
  if (!file) throw new ToolArgError(`"${path}" is not a changed file in this pull request. Use list_changed_files to see valid paths.`);
  return file;
}

export function analyzableFiles(ctx) {
  return [...ctx.files.values()].filter((f) => f.patch && !f.skipReason && f.status !== 'removed');
}

// Build the object every scanning tool returns for a problem it found.
export function toolFinding({ tool, ruleId, file, line, category, severity, confidence, title, explanation, impact, recommendation, suggestedFix, lineText }) {
  return {
    tool, ruleId, path: file.path, line, category, severity, confidence, title, explanation, impact, recommendation,
    suggestedFix: suggestedFix || null, lineText,
  };
}
