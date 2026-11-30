# API documentation

Base URL (local): `http://localhost:4000/api`. All bodies are JSON.

## Conventions

**Authentication.** If the backend has `API_TOKEN` set, send `Authorization: Bearer <token>` on every call except
`GET /api/health` and `POST /api/webhooks/github` (which uses a signature instead).

**Success:** `{ "data": ..., "meta": ... }` (`meta` only for lists).

**Error:** `{ "error": { "code": "...", "message": "...", "details": {...}, "requestId": "..." } }`.

| HTTP | `code` | Meaning |
|---|---|---|
| 400 | `bad_request` | Invalid input. `details.field` names the field |
| 401 | `unauthorized` | Missing/wrong API token, or bad webhook signature |
| 403 | `github_forbidden`, `private_repo...` | GitHub credentials lack permission |
| 404 | `not_found` | Unknown route, analysis or finding (also GitHub 404) |
| 409 | `conflict` | Already running (`details.analysisId`), unfinished analysis, or the PR has new commits (`details.currentSha`) |
| 413 | `payload_too_large` | Body over 100 KB |
| 422 | `github_unprocessable` | GitHub rejected a request (for example a comment line) |
| 429 | `rate_limited`, `github_rate_limited` | Our limit, or GitHub's (`details.retryAfterSeconds`, `details.resetAt`) |
| 500 | `internal_error` | Unexpected. Use `requestId` to find it in the logs |
| 502 | `github_auth_failed`, `github_unreachable`, `github_error` | Problem talking to GitHub |
| 503 | `github_not_configured`, `webhooks_not_configured` | Not set up on this server |

Analysis statuses: `queued`, `running`, `completed`, `partial`, `failed`. Pagination: `?page=1&pageSize=20` (max 100).

## System

### `GET /health` (public)
`200 { "data": { "status": "ok", "database": "ok", "databaseKind": "postgres", "time": "..." } }`. `503` when the database is unreachable.

### `GET /settings`
What this server has configured (never secrets): `geminiConfigured`, `geminiModel`, `githubConfigured`, `githubMethod`
(`token`|`app`|null), `webhooksConfigured`, `autoAnalyzeOnWebhook`, `authRequired`, `semgrepEnabled`, `databaseKind`, `limits`.

### `GET /integrations/github`
Checks the GitHub connection: `{ configured, method, reachable?, rateLimit: { limit, remaining, resetAt }, error? }`.

### `GET /stats`
`{ analyses, byStatus, demoAnalyses, averageRiskScore, findingsBySeverity }` (dismissed findings excluded).

### `GET /risk-model`
The scoring tables and thresholds used by the formula.

## Demo mode

### `GET /demo/fixtures`
`[{ id, title, description, highlights, files }]`.

### `POST /demo/analyses`
Body `{ "fixtureId": "user-search-api" }`. `202 { data: { analysisId, status: "queued", mode: "demo" } }`. `404` for unknown IDs.

## Analyses

### `POST /analyses`  (rate limited: `ANALYZE_RATE_LIMIT_PER_HOUR`)
```json
{ "owner": "octocat", "repo": "hello-world", "number": 42, "useAi": true, "confirmPrivateRepoAi": false }
```
`useAi` and `confirmPrivateRepoAi` are optional. `202 { data: { analysisId, status: "queued", links: { self } } }`.
Errors: `400` invalid input (or private repo without consent: `details.field = "confirmPrivateRepoAi"`), `404`, `409`, `429`, `502`, `503`.
If no Gemini key is configured the analysis runs with tools only (`llm.skippedReason = "gemini_not_configured"`).

### `GET /analyses`
Filters: `repo=owner/name`, `mode=live|demo`, `status=...`. Returns `{ data: [analysis], meta: { page, pageSize, total, totalPages } }`.

### `GET /analyses/:id`
```json
{ "data": {
  "id": "…", "mode": "live", "status": "completed", "currentStep": "done",
  "repository": { "fullName": "octocat/hello-world", "isDemo": false },
  "pullRequest": { "number": 42, "title": "…", "headSha": "…", "url": "…" },
  "risk": { "score": 74, "category": "critical", "breakdown": { "totalPoints": 80, "bySeverity": {…}, "byConfidence": {…}, "byVerification": {…}, "topFiles": [{ "path": "…", "points": 25 }], "reasons": ["…"], "incomplete": false } },
  "summary": "…", "llm": { "used": true, "model": "gemini-2.5-flash", "skippedReason": null },
  "incomplete": false, "incompleteReasons": [], "iterations": 4, "tokensUsed": 12034,
  "error": null,
  "run": { "stopReason": "model_finished", "toolCalls": 5, "policyViolations": 0, "llmError": null, "rejectedFindings": [], "aiOverview": "…" },
  "counts": { "active": 4, "bySeverity": { "critical": 0, "high": 3, "medium": 1, "low": 0, "informational": 0 } }
} }
```
`risk` is `null` until the analysis has finished scoring.

### `GET /analyses/:id/steps`
`{ steps: [{ seq, kind, name, status, detail, durationMs }], toolExecutions: [{ seq, iteration, tool, origin: "baseline"|"model", args, status: "ok"|"error"|"timeout"|"rejected", resultSummary, result, error, durationMs }] }`.

### `GET /analyses/:id/findings`
Filters: `severity`, `verification`, `review`, `q` (search in title, path, category, ID). Each finding:
```json
{ "id": "uuid", "key": "F-3a9c81d02e", "title": "SQL query built from a string", "severity": "high", "confidence": "medium",
  "category": "injection", "path": "src/users.js", "lineStart": 5, "lineEnd": 5,
  "evidence": [ { "type": "diff", "line": 5, "text": "const result = await db.query(\"SELECT …\" + name …)" },
                { "type": "tool", "tool": "run_pattern_scan", "ruleId": "sql-string-build", "line": 5, "message": "…" } ],
  "explanation": "…", "impact": "…", "recommendation": "…", "suggestedFix": "…",
  "verificationStatus": "confirmed", "source": "tool", "tools": ["run_pattern_scan"], "reasoningSummary": "…",
  "reviewStatus": "pending", "reviewNote": null, "publishedAt": null }
```
`severity`: `critical|high|medium|low|informational`. `verificationStatus`: `confirmed|likely|unverified|false_positive`. `source`: `tool|llm|tool+llm`.

### `GET /analyses/:id/report?format=markdown|json`
`{ data: { format, content } }`. For `markdown`, `content` is a string; for `json`, an object with the analysis, findings and the full agent timeline. Demo reports are labelled.

### `POST /analyses/:id/publish`
```json
{ "findingIds": ["uuid"], "dryRun": true }          // preview: returns what would be posted, posts nothing
{ "findingIds": ["uuid"], "confirm": true }         // post. findingIds optional: defaults to all approved, unpublished findings
```
Rules: only **approved** findings; `confirm: true` required (unless `dryRun`); not for demo analyses; the analysis must be finished;
the pull request must still be at the analysed commit (`409` otherwise). Posts one review of inline comments. If GitHub
rejects a comment's line (`422`) it posts one summary comment instead (`mode: "summary"`). Response:
`{ data: { dryRun: false, published: 2, mode: "review", githubId: 123 } }`. It never merges and never changes files.

## Findings

### `GET /findings/:id`
The finding plus `decisions` (history of review decisions).

### `PATCH /findings/:id`
```json
{ "reviewStatus": "dismissed", "note": "test fixture", "falsePositive": true }
```
`reviewStatus`: `pending|approved|dismissed`. `falsePositive` is only allowed with `dismissed` and sets the verification
status to `false_positive`. The analysis risk score is **recomputed** immediately. Already published findings can only be
approved (`409` otherwise).

## Webhook

### `POST /webhooks/github`
Called by GitHub (not by the dashboard). Needs `X-Hub-Signature-256` (HMAC-SHA256 of the raw body with
`GITHUB_WEBHOOK_SECRET`), `X-GitHub-Event`, `X-GitHub-Delivery`.

| Event | Result |
|---|---|
| `ping` | `200 { status: "pong" }` |
| `pull_request` opened / synchronize / reopened / ready_for_review | `AUTO_ANALYZE_ON_WEBHOOK=true`: `202 { status: "started", analysisId }` (or `already_running`); otherwise `202 { status: "received" }` |
| anything else | `202 { status: "ignored" }` |
| repeated delivery ID | `200 { status: "duplicate_delivery" }` |

Bad signature: `401`. Secret not configured: `503`. Private repositories are analysed without the AI from a webhook.

## Example with curl

```bash
TOKEN=your-api-token
curl -s -X POST http://localhost:4000/api/demo/analyses -H "Authorization: Bearer $TOKEN" \
     -H "Content-Type: application/json" -d '{"fixtureId":"user-search-api"}'
curl -s http://localhost:4000/api/analyses -H "Authorization: Bearer $TOKEN"
```
