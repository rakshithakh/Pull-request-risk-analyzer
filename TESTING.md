# Testing and evaluation

Nothing here calls the real GitHub or Gemini APIs. Both are replaced by fakes, so tests are free, fast and repeatable.

## How to run

```bash
cd backend  && npm test                          # 90 tests, in-memory Postgres (nothing to install)
cd backend  && TEST_DATABASE_URL=postgresql://user:pw@localhost:5432/test_db npm test   # same tests, real PostgreSQL
cd frontend && npm test                          # 25 tests (needs backend packages installed: npm ci in backend/)
npm run lint                                     # from the root: ESLint, backend + frontend
cd backend  && npm run eval                      # evaluation on planted bugs (no AI, no cost)
cd backend  && npm run eval:check                # fails if the numbers drop below the saved baseline (used in CI)
```
With `TEST_DATABASE_URL`, each test file drops and recreates the `public` schema. **Use a throw-away database.**

## What the backend tests cover (90 tests)

| Area | Examples of what is checked |
|---|---|
| **API validation** | Bad owner/repo/number, path tricks, wrong types, bad enums, oversized and malformed bodies, one JSON error shape, 400 with the field name |
| **Auth and security headers** | 401 without/with wrong token, public health, CORS allow/deny, helmet headers |
| **Agent iteration limits** | `AGENT_MAX_ITERATIONS`, per-round and total tool-call caps, token budget |
| **Tool allowlisting** | Unknown tools and scanner-only tools rejected and recorded; violation limit stops the run and skips synthesis |
| **Argument validation** | `../../etc/passwd`, absolute and backslash paths, unknown keys, bad ranges, files outside the PR |
| **Risk score** | Matches the documented formula, deterministic, bounded 0-100, monotonic, verification/dismissal effects, thresholds |
| **Finding schema** | Required fields, enum values, evidence length, invalid items dropped individually, cap of 15 |
| **Missing / invalid API keys** | No key: tools-only result; invalid key: `partial` with tool findings kept and no synthesis; quota; timeout; malformed JSON |
| **GitHub failures** | 404, 401, 403, 422, rate limits (reset time, `Retry-After`), 5xx retries, network errors, no retry for writes, pagination |
| **Webhook signatures** | Valid, tampered, malformed, wrong secret, missing; redelivery ignored; private repos never use the AI |
| **Duplicate suppression** | Same-line tool + model finding merge; stable IDs; duplicate model findings; unique constraints in the database |
| **Incomplete diffs** | Files without a patch, file lists shorter than the PR, size limits: analysis flagged incomplete/partial with reasons |
| **Prompt injection** | A diff that tells the AI to report nothing: tool findings survive, the forbidden tool call is blocked, the attempt is reported |
| **Hallucinations** | Invented code, wrong line numbers, unknown files, context-only lines, severity self-promotion |
| **Errors and timeouts** | Hung AI request, hung tool, killed ESLint child process, crashing runner, restart recovery |
| **Human review and publishing** | Approve/dismiss, score recomputation, confirm required, dry run, stale commit (409), 422 fallback, demo never publishable |
| **Secrets** | Secret formats (assembled at runtime so this repo has no real-looking secrets), masking, no secret in any API output or log |
| **Database** | Repeatable migrations, constraints, cascade deletes, JSON round-trips, review history (on pg-mem **and** PostgreSQL 16) |
| **Gemini adapter** | Tool declarations, function-call parsing, history conversion, token usage, JSON mode, error classification, key redaction |

## What the frontend tests cover (25 tests)

Utility functions and the API client, plus journeys through the **real app against the real backend** in a simulated
browser (jsdom): run a demo, watch it finish, see the risk summary, filter findings, open a finding (evidence is shown and
secrets are masked), approve it, see publishing disabled for demos, read the timeline, copy the report, history filters, settings,
the scoring explainer, theme toggle, and the "API token needed" error flow. The redesign adds tests for the collapsible
sidebar (and remembering it), the Ctrl+K command palette (filter, Enter to navigate, Escape), the Findings inbox with
deep-linking into the evidence drawer, and the timeline builder that orders real steps and tool calls.

These tests do **not** prove the visual design looks right. The redesign was checked separately by screenshotting every page in
headless Chrome (desktop, mobile, dark, light); no automated visual-regression tests exist.

## Evaluation: planted bugs

`evaluation/fixtures/` holds 13 small pull requests: 8 with planted issues the tools *can* see (SQL and command
injection, secrets, `eval`, XSS sinks, weak crypto, JWT `none`, empty catch and logic slips), 3 with issues that need
**reasoning** (missing ownership check, race condition, null handling) and 2 clean ones. Each `meta.json` lists what was planted.
The runner executes the real pipeline and matches findings to the planted issues by file, line and category.

**Measured result, tools only (no AI), run in the build sandbox:**

| Metric | Value |
|---|---|
| Planted issues | 17 in 13 pull requests |
| Found | 14 |
| **Recall** | **82%** (14/17) |
| **Precision** | **100%** (14 of 14 reported findings matched a planted issue) |
| F1 | 0.904 |
| Recall on issues a tool can see | 100% (14/14) |
| Recall on issues needing reasoning | 0% (0/3) |
| Clean PRs with false alarms | 0 of 2 |

How to read this honestly:
- **The dataset is tiny and hand-made, by the same author as the tools.** It is optimistic and is **not a benchmark**.
  Real code is messier; expect lower recall and some false positives.
- The 0% on reasoning issues is the point: that is the gap the AI step is meant to fill. **No Gemini evaluation was run**
  (no key in the build environment). Run `npm run eval:gemini` with your key to measure it, several times, because model output varies.
- Real issues that were not planted count as false positives, so precision can be understated, especially with an AI model.
- The saved baseline (`evaluation/expected-results/tools-baseline.json`) only guards against *regressions* of the tools.

## Not tested

Real Gemini and GitHub calls, a real Semgrep binary, deployment, a real browser and accessibility tooling, Windows/macOS,
Node 20, load and performance, and security testing by an outside party.
