// Reads settings from environment variables (see backend/.env.example) and checks them.
// Keeping this in one place means the rest of the code never touches process.env directly.

export class ConfigError extends Error {
  constructor(problems) {
    super(`Invalid configuration:\n - ${problems.join('\n - ')}`);
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

function readInt(env, name, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}, problems) {
  const raw = env[name];
  if (raw === undefined || raw === '') return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || n > max) {
    problems.push(`${name} must be an integer between ${min} and ${max} (got "${raw}")`);
    return fallback;
  }
  return n;
}

function readBool(env, name, fallback) {
  const raw = (env[name] ?? '').toString().trim().toLowerCase();
  if (raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(raw);
}

export function loadConfig(env = process.env) {
  const problems = [];
  const nodeEnv = env.NODE_ENV || 'development';
  if (!['development', 'test', 'production'].includes(nodeEnv)) {
    problems.push('NODE_ENV must be development, test or production');
  }
  const isProduction = nodeEnv === 'production';

  const dbMode = (env.DB_MODE || 'postgres').toLowerCase();
  if (!['postgres', 'memory'].includes(dbMode)) problems.push('DB_MODE must be "postgres" or "memory"');
  if (dbMode === 'memory' && isProduction) problems.push('DB_MODE=memory is for local demos only, not production');
  if (dbMode === 'postgres' && !env.DATABASE_URL) {
    problems.push('DATABASE_URL is required (or set DB_MODE=memory for a zero-setup local demo)');
  }
  const databaseSsl = (env.DATABASE_SSL || 'false').toLowerCase();
  if (!['false', 'true', 'no-verify'].includes(databaseSsl)) problems.push('DATABASE_SSL must be false, true or no-verify');

  const apiToken = env.API_TOKEN || '';
  if (isProduction && apiToken.length < 16) problems.push('API_TOKEN (at least 16 characters) is required in production');

  const corsOrigins = (env.CORS_ORIGINS || 'http://localhost:5173').split(',').map((s) => s.trim()).filter(Boolean);
  if (isProduction && corsOrigins.includes('*')) problems.push('CORS_ORIGINS must list real origins in production, not *');

  // AUTH_MODE=none  : single-user mode (optional shared API token). The original behaviour.
  // AUTH_MODE=github: many users. Each signs in with GitHub; everything they see and do is scoped to them.
  const authMode = (env.AUTH_MODE || 'none').toLowerCase();
  if (!['none', 'github'].includes(authMode)) problems.push('AUTH_MODE must be "none" or "github"');
  const baseUrl = (env.BASE_URL || (isProduction ? '' : 'http://localhost:5173')).replace(/\/$/, '');
  const sessionSecret = env.SESSION_SECRET || '';
  if (authMode === 'github') {
    for (const [name, value] of [['GITHUB_CLIENT_ID', env.GITHUB_CLIENT_ID], ['GITHUB_CLIENT_SECRET', env.GITHUB_CLIENT_SECRET],
      ['GITHUB_APP_ID', env.GITHUB_APP_ID], ['GITHUB_APP_PRIVATE_KEY', env.GITHUB_APP_PRIVATE_KEY], ['GITHUB_APP_SLUG', env.GITHUB_APP_SLUG]]) {
      if (!value) problems.push(`${name} is required when AUTH_MODE=github`);
    }
    if (sessionSecret.length < 32) problems.push('SESSION_SECRET (at least 32 characters) is required when AUTH_MODE=github');
    if (!/^https?:\/\/[^/]+/.test(baseUrl)) problems.push('BASE_URL (the public address users open, e.g. https://app.example.com) is required when AUTH_MODE=github');
    if (isProduction && !baseUrl.startsWith('https://')) problems.push('BASE_URL must start with https:// in production');
  }

  const config = {
    nodeEnv,
    auth: {
      mode: authMode,
      baseUrl,
      sessionSecret,
      sessionTtlHours: readInt(env, 'SESSION_TTL_HOURS', 168, { min: 1, max: 24 * 90 }, problems),
      publishReauthHours: readInt(env, 'PUBLISH_REAUTH_HOURS', 24, { min: 1, max: 24 * 30 }, problems),
      cookieName: 'prr_sid',
      cookieSecure: baseUrl.startsWith('https://'),
    },
    isProduction,
    port: readInt(env, 'PORT', 4000, { min: 1, max: 65535 }, problems),
    db: {
      mode: dbMode,
      url: env.DATABASE_URL || '',
      ssl: databaseSsl,
    },
    apiToken,
    corsOrigins,
    github: {
      apiUrl: (env.GITHUB_API_URL || 'https://api.github.com').replace(/\/$/, ''),
      token: env.GITHUB_TOKEN || '',
      appId: env.GITHUB_APP_ID || '',
      appPrivateKey: (env.GITHUB_APP_PRIVATE_KEY || '').replace(/\\n/g, '\n'),
      webhookSecret: env.GITHUB_WEBHOOK_SECRET || '',
      clientId: env.GITHUB_CLIENT_ID || '',
      clientSecret: env.GITHUB_CLIENT_SECRET || '',
      appSlug: env.GITHUB_APP_SLUG || '',
      oauthUrl: (env.GITHUB_OAUTH_URL || 'https://github.com').replace(/\/$/, ''),
      autoAnalyzeOnWebhook: readBool(env, 'AUTO_ANALYZE_ON_WEBHOOK', false),
      requestTimeoutMs: readInt(env, 'GITHUB_REQUEST_TIMEOUT_MS', 15000, { min: 1000 }, problems),
    },
    gemini: {
      apiKey: env.GEMINI_API_KEY || '',
      // The model name changes over time. Check Google AI Studio for the current list.
      model: env.GEMINI_MODEL || 'gemini-2.5-flash',
      requestTimeoutMs: readInt(env, 'LLM_REQUEST_TIMEOUT_MS', 45000, { min: 1000 }, problems),
    },
    agent: {
      maxIterations: readInt(env, 'AGENT_MAX_ITERATIONS', 6, { min: 1, max: 20 }, problems),
      maxToolCallsPerIteration: readInt(env, 'AGENT_MAX_TOOL_CALLS_PER_ITERATION', 4, { min: 1, max: 10 }, problems),
      maxToolCallsTotal: readInt(env, 'AGENT_MAX_TOOL_CALLS_TOTAL', 20, { min: 1, max: 100 }, problems),
      toolTimeoutMs: readInt(env, 'TOOL_TIMEOUT_MS', 20000, { min: 500 }, problems),
      analysisTimeoutMs: readInt(env, 'ANALYSIS_TIMEOUT_MS', 180000, { min: 5000 }, problems),
      maxTokens: readInt(env, 'MAX_TOKENS_PER_ANALYSIS', 60000, { min: 1000 }, problems),
      maxPolicyViolations: readInt(env, 'AGENT_MAX_POLICY_VIOLATIONS', 3, { min: 1, max: 20 }, problems),
    },
    limits: {
      maxFiles: readInt(env, 'MAX_FILES', 60, { min: 1, max: 500 }, problems),
      maxPatchCharsPerFile: readInt(env, 'MAX_PATCH_CHARS_PER_FILE', 40000, { min: 1000 }, problems),
      maxTotalPatchChars: readInt(env, 'MAX_TOTAL_PATCH_CHARS', 200000, { min: 1000 }, problems),
      maxFileContentBytes: readInt(env, 'MAX_FILE_CONTENT_BYTES', 200000, { min: 1000 }, problems),
    },
    rateLimit: {
      perMinute: readInt(env, 'RATE_LIMIT_PER_MIN', 120, { min: 1 }, problems),
      analyzePerHour: readInt(env, 'ANALYZE_RATE_LIMIT_PER_HOUR', 20, { min: 1 }, problems),
    },
    tools: {
      semgrepPath: env.SEMGREP_PATH || '',
      semgrepConfig: env.SEMGREP_CONFIG || '',
    },
    logLevel: env.LOG_LEVEL || 'info',
  };

  if (problems.length > 0) throw new ConfigError(problems);

  // Every value in here is redacted from log output.
  config.secrets = [
    config.apiToken, config.github.token, config.github.appPrivateKey, config.github.webhookSecret,
    config.github.clientSecret, config.auth.sessionSecret, config.gemini.apiKey, config.db.url,
  ].filter((s) => s && s.length >= 8);

  return Object.freeze(config);
}
