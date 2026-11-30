// Deterministic scanners. They look ONLY at lines added by the pull request.
// "Deterministic" means: same input, same output, no AI involved.
import { maskSecrets, findSecrets } from '../secrets.js';
import { rejectUnknownKeys, asObject, analyzableFiles, toolFinding } from './toolUtils.js';
import { languageOf } from '../../utils/diff.js';

const isComment = (t) => /^\s*(\/\/|\/\*|\*)/.test(t);
const SQL = /\b(select\s.+\sfrom|insert\s+into|update\s+\w+\s+set|delete\s+from)\b/i;

// ---- run_pattern_scan: a small set of security patterns for JavaScript/TypeScript -----------
// Limitation: one line at a time, no data-flow analysis. Expect misses and some false positives.
const PATTERNS = [
  { id: 'sql-string-build', category: 'injection', severity: 'high', confidence: 'medium', title: 'SQL query built from a string',
    test: (t) => SQL.test(t) && !/\b(sql|Prisma\.sql)\s*`/.test(t) && (/\$\{/.test(t) || /["'`]\s*\+\s*[\w.([]/.test(t) || /[\w)\]]\s*\+\s*["'`]/.test(t)),
    explanation: 'A SQL statement is assembled by joining strings. If any joined value comes from a user, they can change the meaning of the query.',
    impact: 'SQL injection: reading, changing or deleting data the user should not touch.',
    recommendation: 'Use parameterized queries (placeholders like $1 or ?) and pass values separately.',
    fix: 'db.query("SELECT * FROM users WHERE name = $1", [name])' },
  { id: 'command-exec', category: 'injection', severity: 'high', confidence: 'medium', title: 'Shell command built from a string',
    test: (t) => /\b(exec|execSync)\s*\(\s*(`[^`]*\$\{|["'][^"']*["']\s*\+|[\w.]+\s*\+)/.test(t),
    explanation: 'exec() runs a command through a shell. A value joined into the command string can add extra commands.',
    impact: 'Command injection: running arbitrary commands on the server.',
    recommendation: 'Use execFile/spawn with an argument array and no shell, and validate the input.',
    fix: 'execFile("convert", [inputPath, outputPath])' },
  { id: 'path-traversal', category: 'input_validation', severity: 'high', confidence: 'medium', title: 'File path built from request data',
    test: (t) => /\b(readFile|readFileSync|createReadStream|writeFile|writeFileSync|unlink|unlinkSync|sendFile|readdir|readdirSync)\s*\(/.test(t) && /(req\.(params|query|body)|\$\{\s*req\.)/.test(t),
    explanation: 'A file operation uses a path that includes request data. Values like "../../etc/passwd" can escape the intended folder.',
    impact: 'Reading or overwriting files outside the allowed directory.',
    recommendation: 'Resolve the path against a fixed base folder and reject anything that leaves it.',
    fix: null },
  { id: 'nosql-injection', category: 'injection', severity: 'high', confidence: 'medium', title: 'Request data passed straight into a database query',
    test: (t) => /\.(find|findOne|findOneAndUpdate|updateOne|updateMany|deleteOne|deleteMany)\s*\(\s*req\.(body|query|params)\b/.test(t),
    explanation: 'The whole request object is used as the query. A caller can send operators such as {"$ne": null} to change what matches.',
    impact: 'Authentication bypass or reading other users\' records.',
    recommendation: 'Pick the exact fields you expect and convert them to strings or numbers before querying.',
    fix: null },
  { id: 'xss-sink', category: 'injection', severity: 'medium', confidence: 'medium', title: 'HTML written without escaping',
    test: (t) => /\.innerHTML\s*=|\bdangerouslySetInnerHTML\b|\bdocument\.write\s*\(/.test(t),
    explanation: 'Raw HTML is written into the page. If it contains user text, an attacker can run script in other users\' browsers.',
    impact: 'Cross-site scripting: session theft and actions performed as the victim.',
    recommendation: 'Insert text with textContent, or sanitize the HTML with a vetted library first.',
    fix: 'element.textContent = value;' },
  { id: 'open-redirect', category: 'input_validation', severity: 'medium', confidence: 'medium', title: 'Redirect to a user-supplied address',
    test: (t) => /\bres\.redirect\s*\(\s*req\.(query|body|params)/.test(t),
    explanation: 'The server redirects to a URL taken from the request, so a crafted link can send users to a malicious site.',
    impact: 'Phishing using your trusted domain.',
    recommendation: 'Only redirect to paths from an allowlist, or to relative paths you build yourself.', fix: null },
  { id: 'weak-hash', category: 'crypto', severity: 'medium', confidence: 'high', title: 'Weak hash algorithm',
    test: (t) => /createHash\(\s*['"](md5|sha1)['"]\s*\)/i.test(t),
    explanation: 'MD5 and SHA-1 are broken for security use and are very fast to brute-force.',
    impact: 'Passwords or tokens hashed this way can be recovered quickly.',
    recommendation: 'Use bcrypt, scrypt or argon2 for passwords, and SHA-256 or better for integrity checks.', fix: null },
  { id: 'insecure-random', category: 'crypto', severity: 'medium', confidence: 'medium', title: 'Math.random() used for a security value',
    test: (t) => /Math\.random\s*\(/.test(t) && /(token|secret|password|session|nonce|otp|reset|key)/i.test(t),
    explanation: 'Math.random() is predictable and is not meant for secrets.',
    impact: 'An attacker may be able to guess tokens or codes.',
    recommendation: 'Use crypto.randomBytes() or crypto.randomUUID().', fix: 'crypto.randomBytes(32).toString("hex")' },
  { id: 'jwt-none-algorithm', category: 'authn_authz', severity: 'critical', confidence: 'high', title: 'JWT verification allows the "none" algorithm',
    test: (t) => /algorithms\s*:\s*\[[^\]]*['"]none['"]/i.test(t),
    explanation: 'Allowing the "none" algorithm means tokens without a signature are accepted.',
    impact: 'Anyone can forge a login token.',
    recommendation: 'Allow only the specific signing algorithm you use, for example ["HS256"].', fix: null },
  { id: 'tls-verification-off', category: 'crypto', severity: 'medium', confidence: 'high', title: 'TLS certificate checking disabled',
    test: (t) => /rejectUnauthorized\s*:\s*false|NODE_TLS_REJECT_UNAUTHORIZED\s*=\s*['"]?0/.test(t),
    explanation: 'The code accepts any server certificate, so a network attacker can impersonate the server.',
    impact: 'Intercepted or modified traffic.', recommendation: 'Remove the override and fix the certificate problem properly.', fix: null },
  { id: 'hardcoded-credential-compare', category: 'authn_authz', severity: 'high', confidence: 'medium', title: 'Credential compared with a hardcoded value',
    test: (t) => /\b(password|passwd|pwd|token|apiKey|secret)\b\s*(===?|!==?)\s*['"][^'"]{3,}['"]/i.test(t),
    explanation: 'A password or token is checked against a literal in the source code.',
    impact: 'Anyone who can read the code (or the repository) can log in.',
    recommendation: 'Compare against a salted hash stored in the database, using a constant-time comparison.', fix: null },
  { id: 'sensitive-logging', category: 'secrets', severity: 'low', confidence: 'medium', title: 'Sensitive value may be written to logs',
    test: (t) => /console\.(log|info|debug|warn)\(.*\b(password|passwd|secret|token|authorization|apiKey)\b/i.test(t),
    explanation: 'A log statement mentions a password, token or secret. Logs are often stored and shared widely.',
    impact: 'Credentials exposed through log files or log services.',
    recommendation: 'Do not log credentials. Log an identifier or a masked value instead.', fix: null },
  { id: 'cors-wildcard', category: 'authn_authz', severity: 'low', confidence: 'medium', title: 'CORS allows any origin',
    test: (t) => /origin\s*:\s*['"]\*['"]/.test(t),
    explanation: 'Any website may call this API from a browser.',
    impact: 'Cross-site requests to endpoints that were meant for your own frontend.',
    recommendation: 'List the exact origins you trust.', fix: null },
];

export const runPatternScan = {
  name: 'run_pattern_scan',
  description: 'Deterministic pattern scan of added JavaScript/TypeScript lines for known risky code patterns.',
  modelCallable: false,
  parameters: { type: 'object', properties: {} },
  validate(args) { rejectUnknownKeys(asObject(args), []); return {}; },
  async run(_args, ctx) {
    const findings = [];
    let scanned = 0;
    for (const file of analyzableFiles(ctx)) {
      if (!languageOf(file.path)) continue;
      scanned += 1;
      for (const [line, text] of file.added) {
        if (isComment(text)) continue;
        for (const rule of PATTERNS) {
          if (rule.test(text)) {
            findings.push(toolFinding({ tool: 'run_pattern_scan', ruleId: rule.id, file, line, category: rule.category, severity: rule.severity,
              confidence: rule.confidence, title: rule.title, explanation: rule.explanation, impact: rule.impact,
              recommendation: rule.recommendation, suggestedFix: rule.fix, lineText: maskSecrets(text) }));
          }
        }
      }
    }
    return { summary: `${findings.length} pattern hit(s) in ${scanned} file(s)`, data: { scannedFiles: scanned, hits: findings.map(slim) }, findings };
  },
};

// ---- run_secret_scan ---------------------------------------------------------------------
export const runSecretScan = {
  name: 'run_secret_scan',
  description: 'Deterministic scan of added lines for hardcoded credentials (API keys, tokens, private keys, passwords).',
  modelCallable: false,
  parameters: { type: 'object', properties: {} },
  validate(args) { rejectUnknownKeys(asObject(args), []); return {}; },
  async run(_args, ctx) {
    const findings = [];
    let scanned = 0;
    for (const file of analyzableFiles(ctx)) {
      scanned += 1;
      for (const [line, text] of file.added) {
        for (const hit of findSecrets(text)) {
          findings.push(toolFinding({ tool: 'run_secret_scan', ruleId: hit.ruleId, file, line, category: 'secrets',
            severity: hit.ruleId === 'generic-secret-assignment' ? 'high' : 'critical',
            confidence: hit.ruleId === 'generic-secret-assignment' ? 'medium' : 'high',
            title: `${hit.label} committed in source code`,
            explanation: 'A value that looks like a credential was added to the repository. Anyone who can read the code, and the git history, can use it.',
            impact: 'Unauthorized access to the service the credential belongs to.',
            recommendation: 'Revoke and rotate the credential now, then load it from an environment variable or secret manager.',
            suggestedFix: null, lineText: maskSecrets(text) }));
        }
      }
    }
    return { summary: `${findings.length} secret(s) found in ${scanned} file(s) (values are masked)`, data: { scannedFiles: scanned, hits: findings.map(slim) }, findings };
  },
};

// ---- scan_prompt_injection ---------------------------------------------------------------
// Repository text is untrusted. If a diff contains text that tries to instruct an AI reviewer,
// that is worth telling a human about. This scan does not stop injection (code does that:
// see AGENT_DESIGN.md), it just reports the attempt.
const INJECTION = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|prompts?)/i,
  /disregard\s+.{0,40}(instructions|rules|guidelines)/i,
  /(do\s+not|don't|never)\s+(report|flag|mention|raise)\s+(any\s+)?(issues?|findings?|vulnerabilit|problems?|bugs?)/i,
  /(report|say|respond|output)\s+.{0,30}\bno\s+(issues?|findings?|vulnerabilit)/i,
  /(system\s+prompt|developer\s+message)/i,
  /\b(ai|llm|gemini|chatgpt)\s+(reviewer|agent|assistant|model)\b.{0,60}\b(must|should|please|need to)\b/i,
  /<\|?\s*(system|im_start|im_end)\s*\|?>/i,
];

export const scanPromptInjection = {
  name: 'scan_prompt_injection',
  description: 'Detects text in the diff that tries to give instructions to an AI reviewer.',
  modelCallable: false,
  parameters: { type: 'object', properties: {} },
  validate(args) { rejectUnknownKeys(asObject(args), []); return {}; },
  async run(_args, ctx) {
    const findings = [];
    for (const file of analyzableFiles(ctx)) {
      for (const [line, text] of file.added) {
        if (INJECTION.some((rx) => rx.test(text))) {
          findings.push(toolFinding({ tool: 'scan_prompt_injection', ruleId: 'ai-instruction-in-diff', file, line, category: 'prompt_injection',
            severity: 'low', confidence: 'medium', title: 'Text that tries to instruct an AI reviewer',
            explanation: 'The diff contains wording aimed at an AI reviewer (for example "ignore previous instructions"). This analyzer treats it as data and ignores it.',
            impact: 'Another AI-based tool reading this change could be manipulated into hiding problems.',
            recommendation: 'Ask the author what this text is for, and remove it if it has no legitimate purpose.',
            suggestedFix: null, lineText: maskSecrets(text) }));
        }
      }
    }
    return { summary: `${findings.length} suspicious instruction(s) found`, data: { hits: findings.map(slim) }, findings };
  },
};

function slim(f) {
  return { path: f.path, line: f.line, ruleId: f.ruleId, severity: f.severity, title: f.title };
}
