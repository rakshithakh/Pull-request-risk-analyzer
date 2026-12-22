# PR Risk Analyzer

An AI-assisted security review tool for GitHub pull requests. An LLM agent investigates code changes using a
restricted set of read-only tools, every finding is verified against the actual diff, and a person approves any
comment before it is posted to GitHub.

**Live demo:** https://pull-request-risk-analyzer.onrender.com (the first load may take about a minute on the free tier)

![Analysis overview](docs/screenshots/analysis-overview.png)

## Features

- **Agentic AI review.** Gemini investigates a pull request through five read-only tools (`list_changed_files`,
  `read_diff`, `read_file_context`, `search_context`, `verify_finding`). The backend validates every tool request
  against an allowlist, checks its arguments, enforces time and iteration limits, and records each call.
- **Evidence-based findings.** Each AI finding must quote code that appears on a changed line. Unsupported claims
  are discarded and wrong line numbers are corrected. Deterministic scanners (ESLint, secret detection, risky-pattern
  checks) run without AI and provide confirmed findings.
- **Explainable risk score.** A 0–100 score computed from severity, verification status, confidence and file
  sensitivity, using a documented formula.
- **Human-approved publishing.** Findings are reviewed in the dashboard. Only approved findings can be posted, as
  review comments, after a preview and an explicit confirmation. The tool never merges, pushes or edits files.
- **GitHub sign-in and multi-user isolation.** Users sign in with GitHub OAuth. They choose repositories from their
  own GitHub App installations, and their analyses, findings and history are private to them.
- **Dashboard.** Overview with trend charts, a findings inbox, an agent timeline showing every step and tool call,
  Markdown and JSON report export, and dark and light themes.
- **Demo mode.** Three sample pull requests run without GitHub or Gemini credentials. The tools run on the sample
  code; the AI steps are scripted and clearly labelled.

## Architecture

```
React dashboard ──HTTPS/JSON──▶ Express API ──▶ Analysis service ──▶ Agent orchestrator
                                     │                                  │
                                     │                                  ├─ Deterministic tools (ESLint, secret scan, pattern scan)
                                     │                                  ├─ Read-only tools for the model (allowlisted, validated)
                                     │                                  └─ Gemini API (tool requests, structured findings)
                                     ├─ GitHub REST API (OAuth, App installations, pull requests)
                                     └─ PostgreSQL (users, sessions, analyses, steps, tool calls, findings, decisions)
```

The analysis runs as a state machine: `ingest → baseline tools → investigate → synthesize → score`. Limits on
iterations, tool calls, tokens and time are enforced in code, not in prompts. See
[ARCHITECTURE.md](ARCHITECTURE.md) and [AGENT_DESIGN.md](AGENT_DESIGN.md) for details.

## Tech stack

| Layer | Technologies |
|---|---|
| Frontend | React, Vite, Tailwind CSS, React Router, Lucide icons |
| Backend | Node.js, Express.js, REST API, helmet, express-rate-limit |
| Database | PostgreSQL (`pg` driver), SQL migrations, parameterized queries |
| AI | Google Gemini API via `@google/genai`, LLM tool calling, structured JSON output |
| Integrations | GitHub OAuth, GitHub Apps, GitHub REST API, webhook signature verification |
| Security | Server-side sessions with hashed tokens, CSRF protection, isolated subprocesses, secret masking |
| Testing | Node.js built-in test runner, Vitest, React Testing Library |
| CI/CD | GitHub Actions (lint, tests, evaluation), branch protection, Render auto-deploy after checks pass |

## Getting started

### Prerequisites

- Node.js 22 or later
- PostgreSQL 16 (or a hosted database such as Neon)
- Optional: a Gemini API key and a GitHub App or token

### Quick start (demo mode, no credentials needed)

```bash
npm run install:all
npm run dev:backend:memory    # terminal 1: API on http://localhost:4000 with an in-memory database
npm run dev:frontend          # terminal 2: dashboard on http://localhost:5173
```

Open http://localhost:5173, choose **Demo scenarios**, and run a sample. In-memory mode loses all data when the
server stops and is refused in production.

### Full setup with PostgreSQL

```bash
cd backend
cp .env.example .env          # Windows PowerShell: copy .env.example .env
```

Set `DATABASE_URL` in `backend/.env`, then run:

```bash
npm run migrate               # creates the tables (safe to run again)
npm run dev                   # API on http://localhost:4000
```

In a second terminal, run `npm run dev` inside `frontend/`.

### Configuration

Copy `backend/.env.example` to `backend/.env`. Never commit this file.

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string |
| `DATABASE_SSL` | `true` for hosted databases that require SSL |
| `GEMINI_API_KEY`, `GEMINI_MODEL` | Enables the AI investigator; without a key, only deterministic tools run |
| `GITHUB_TOKEN` | Single-user access with a personal token (simplest option for local use) |
| `AUTH_MODE` | `none` for single-user use; `github` for GitHub sign-in with per-user access |
| `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET` | OAuth credentials of the GitHub App (multi-user mode) |
| `GITHUB_APP_ID`, `GITHUB_APP_SLUG`, `GITHUB_APP_PRIVATE_KEY` | GitHub App identity and private key (one line, with `\n` for line breaks) |
| `SESSION_SECRET` | At least 32 random characters (multi-user mode) |
| `BASE_URL` | Public address of the app, for example `http://localhost:5173` locally |
| `API_TOKEN` | Shared API token (single-user mode); required in production |
| `GITHUB_WEBHOOK_SECRET` | Optional. Enables webhook signature checks |

### Setting up the GitHub App

1. Create a GitHub App under **Settings → Developer settings → GitHub Apps**.
2. Set the **Callback URL** to `BASE_URL/api/auth/github/callback` and the **Setup URL** to
   `BASE_URL/api/auth/github/setup`.
3. Set repository permissions: **Pull requests** (read and write, needed only for publishing), **Contents**
   (read-only) and **Metadata** (read-only).
4. Generate a client secret and a private key, then fill in the variables above.
5. Install the app on your account, and choose the repositories it may access.

Webhooks are optional !! The app works without them.

## Usage

1. Sign in with GitHub (multi-user mode), or open the dashboard directly (single-user mode).
2. Choose a repository from your installations, then an open pull request.
3. Wait for the agent to finish. The timeline shows each step and tool call.
4. Review the findings: open one to see its evidence, the recommended fix and the verification status.
5. Approve the findings you agree with, preview the comments, and confirm to post them to the pull request.

## Testing

```bash
cd backend  && npm test       # 112 tests: API, security, agent logic, database (in-memory by default)
cd frontend && npm test       # 31 tests: components, pages and user journeys against a real backend
npm run lint                  # ESLint for both packages
cd backend  && npm run eval   # tool-only evaluation on planted bugs (no AI, no cost)
```

Set `TEST_DATABASE_URL` to run the backend tests against a real PostgreSQL database. No test calls GitHub or Gemini;
both are replaced with fakes.

The backend suite covers sign-in and CSRF protection, session handling, cross-user isolation, repository access
checks, publishing rules, webhook signatures, tool allowlisting, argument validation, the risk score, and the Gemini
retry logic. CI runs lint and the backend and frontend suites on every pull request.

## Deployment

The backend and dashboard are deployed together on Render as one Node.js web service:

1. Create a managed PostgreSQL database (for example on Neon).
2. Create a Render Web Service from this repository, with root directory `backend`, build command
   `npm ci && npm --prefix ../frontend ci --include=dev && npm --prefix ../frontend run build`, start command
   `npm start`, and health check `/api/health`.
3. Add the environment variables from the configuration table, with `NODE_ENV=production`, `DATABASE_SSL=true`,
   `AUTH_MODE=github`, and `BASE_URL` and `CORS_ORIGINS` set to the Render address.
4. Set the GitHub App's callback and setup URLs to the Render address.
 <!-- CI/CD automatic deployment verification -->
6. Enable **Auto-Deploy → After CI Checks Pass**, so a merge deploys only after tests pass.

The server refuses to start in production without a strong `API_TOKEN` (in single-user mode), with the in-memory
database, or with `CORS_ORIGINS=*`.

## Project structure

```
backend/
  src/
    config/        environment loading and validation
    routes/        HTTP routes (auth, analyses, repositories, webhooks)
    controllers/   request handling
    services/      analysis, publishing, reports, authentication, ingestion
    agent/         orchestrator, tools, finding verification, risk score, prompts, secret detection
    integrations/  GitHub client, Gemini provider, webhook signature verification
    database/      connection pool, migrations runner, data access layer
    middleware/    authentication, CSRF, rate limits, error handling
  tests/           backend test suite
database/migrations/   SQL schema (applied in order)
frontend/
  src/             pages, components, hooks, services, utils
evaluation/        planted-bug sample pull requests and the evaluation runner
.github/workflows/ci.yml
```

## Limitations

- **Analysis quality depends on the model.** The AI can miss issues or misjudge context. The verification step
  prevents unsupported claims from being shown as findings, but it cannot confirm that a finding is correct.
- **The scanners are line-based.** They find known patterns, so they produce some false positives and miss issues
  that span several lines.
- **Evaluation is small.** The planted-bug evaluation has 17 issues across 13 sample pull requests and was written by
  the author. It measures regressions, not real-world accuracy.
- **Single-instance design.** Analyses run inside the server process and sessions are stored in the database. A restart
  marks running analyses as failed. A queue would be needed to scale horizontally.
- **Free-tier hosting.** The demo service sleeps when idle and may be slow to start.
- **Code is sent to a third party when AI is enabled.** Changed code goes to Google's Gemini API. Private repositories
  require explicit consent before analysis.

## Security

Security notes, threat model and reporting instructions are in [SECURITY.md](SECURITY.md). Please report
vulnerabilities privately through a GitHub security advisory rather than a public issue.

## License

Add a license file before publishing the repository, for example MIT.
