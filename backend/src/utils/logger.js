// A tiny JSON logger. It removes secrets before anything is printed, so a mistake
// like logging a whole config object cannot leak an API key.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };
const SENSITIVE_KEY = /token|secret|password|authorization|api[-_]?key|private[-_]?key|cookie/i;

export function redact(value, secrets = [], depth = 0) {
  if (depth > 6) return '[depth limit]';
  if (typeof value === 'string') {
    let out = value;
    for (const s of secrets) if (s) out = out.split(s).join('[REDACTED]');
    // Also hide anything shaped like a GitHub or Google credential.
    out = out.replace(/\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{16,}\b/g, '[REDACTED]');
    out = out.replace(/\bAIza[0-9A-Za-z_-]{30,}\b/g, '[REDACTED]');
    return out;
  }
  if (Array.isArray(value)) return value.slice(0, 50).map((v) => redact(v, secrets, depth + 1));
  if (value instanceof Error) {
    return { name: value.name, message: redact(value.message, secrets, depth + 1), code: value.code };
  }
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = SENSITIVE_KEY.test(k) ? '[REDACTED]' : redact(v, secrets, depth + 1);
    }
    return out;
  }
  return value;
}

export function createLogger({ level = 'info', secrets = [], write = (line) => process.stdout.write(line + '\n') } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;
  function log(name, message, fields) {
    if (LEVELS[name] < threshold) return;
    const entry = { time: new Date().toISOString(), level: name, message: redact(String(message), secrets) };
    if (fields !== undefined) entry.fields = redact(fields, secrets);
    write(JSON.stringify(entry));
  }
  return {
    debug: (m, f) => log('debug', m, f),
    info: (m, f) => log('info', m, f),
    warn: (m, f) => log('warn', m, f),
    error: (m, f) => log('error', m, f),
  };
}
