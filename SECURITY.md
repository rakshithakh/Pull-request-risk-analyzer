# Security

## Threat model in one paragraph

The analyzer reads **untrusted text**: diffs, file contents, file names, pull request titles. Any of it may try to trick an
AI ("ignore your instructions"), crash a parser, leak a secret, or reach files and networks it should not. Callers of the
API may send malformed or hostile input. The AI itself may be wrong or manipulated. We therefore **enforce controls in
code** and treat prompt wording as guidance only. *A prompt cannot make an unsafe design safe.*

## Controls that exist (and where)

| Risk | Control | Code |
|---|---|---|
| Prompt injection steers the agent | Model has only 5 read-only tools; allowlist; args validated; paths limited to changed files; violation limit stops the run; deterministic findings are independent of the model; every claim verified against the diff; untrusted data fenced with a random per-run marker | `agent/tools/*`, `orchestrator.js`, `findings.js`, `prompts.js` |
| Injection attempt is invisible | A scan reports instructions aimed at AI reviewers | `scan_prompt_injection` |
| Unsafe subprocess | `spawn` without a shell, empty environment (no API keys), memory limit, hard timeout, output cap. Semgrep: `execFile`, no shell, files written under a fresh temp dir with a path-escape check, then deleted | `eslintTool.js`, `semgrepTool.js` |
| Executing untrusted code | **Never.** ESLint only parses. The repository's own ESLint config is never loaded (a fixed rule list is used). No `npm install`, no test run, no `eval` of repo content | `eslintRunner.js` |
| Path traversal | Tool paths must be changed files; `..`, absolute paths, backslashes, NUL rejected. GitHub names validated (`.` and `..` rejected). File paths URL-encoded per segment | `toolUtils.js`, `validate.js`, `github.js` |
| SQL injection | Every query parameterized; dynamic SQL limited to fixed column allowlists | `database/store.js` |
| Secret leakage | Secrets found in code are **masked before** being stored, logged, returned by the API, or sent to Gemini. Logger redacts configured secrets, token-shaped strings and sensitive keys. Error text from the SDK is scrubbed before storage. No secrets in the frontend bundle (the API token is typed by the user, kept in `sessionStorage`) | `secrets.js`, `logger.js`, `orchestrator.js` |
| Forged webhooks | HMAC-SHA256 over the **raw** body, constant-time compare; invalid or missing signature is 401; redelivered IDs ignored | `webhookSignature.js`, `webhookController.js` |
| Unauthorized API use | Bearer token compared in constant time; required in production (server refuses to start without 16+ chars) | `middleware/index.js`, `config/env.js` |
| Abuse and cost | Global and per-analysis rate limits; 100 KB body limit; per-analysis token, tool-call, time and size limits | `middleware`, `config` |
| Cross-site use | CORS allowlist (`CORS_ORIGINS`, no `*` in production); only GET/POST/PATCH; `helmet` headers; no cookies are used (Bearer token) | `app.js` |
| Unwanted GitHub actions | Publishing needs: approved findings, `confirm: true`, an unchanged commit SHA, a live (non-demo) analysis, a token with write permission. Never merges, never pushes, never edits files. Webhooks cannot publish | `publishService.js` |
| Private code sent to a third party | Private repositories require explicit `confirmPrivateRepoAi`; webhooks never use the AI for private repositories | `analysisService.js`, `webhookController.js` |
| Weak production config | Server refuses: no `API_TOKEN`, `DB_MODE=memory`, `CORS_ORIGINS=*` | `config/env.js` |
| Oversized or hostile diffs | Per-file and total size caps, file cap, skipped generated/vendored/binary files; incomplete analysis is reported | `ingest.js` |

## Rotating and handling secrets

- Keep secrets only in environment variables (`backend/.env`, or your host's secret store). `.env` is git-ignored.
- If a key ever appears in a chat, a screenshot, a log or a commit, **revoke and replace it**.
- Use the smallest GitHub permissions: read-only unless you need to publish comments.
- No production secrets are baked into any build artifact.

## Known limitations and open items

- **Advisory in a dependency.** `npm audit` reports `minimatch` (a dependency of ESLint and the TypeScript parser) with a
  moderate denial-of-service advisory and no upstream fix at the time of writing. The analyzer only passes its own fixed
  patterns to it, never patterns from a repository, so the exposure is low, but re-check `npm audit` regularly.
- **Single shared API token.** No users, roles or audit identity. Decisions are recorded as `dashboard-user`.
- **CPU-bound in-process work** (pattern scan, diff parsing) cannot be interrupted by timers. Inputs are size-capped instead.
- **Scanner patterns are heuristic.** They can miss secrets and flag harmless code. Masking protects the values that are found, not the ones that are missed:
  a secret in a format we do not recognise can still reach the Gemini API when the AI is enabled.
- **Third-party data handling.** With the AI on, changed code goes to Google. Review the terms for your API tier.
- **Not penetration tested.** No external security review, fuzzing or load testing was done.
- **Webhook replay window.** The seen-delivery list is in memory (last 1,000) and resets on restart.
- **Rate limits are per process.** Running several instances would need a shared store.

## Reporting a vulnerability

Open a private security advisory on your repository (or contact the maintainer directly). Please do not file public
issues for security problems.
