# PR Risk Analyzer

An AI agent that investigates GitHub pull requests, checks its own claims with tools, and produces an
**evidence-based risk report**. A person decides what gets posted back to GitHub.

Built with **JavaScript only**: React + Vite + Tailwind on the front, Node.js + Express on the back, PostgreSQL for
data, and Google's Gemini API (official `@google/genai` SDK) for the AI part. **No Docker, no TypeScript.**

> **Read this first.** This project reports *leads for a human reviewer*, not proof. It cannot find every bug or
> vulnerability, the risk score is a heuristic (not the probability of a breach), and several parts have **not** been
> tested against the real GitHub and Gemini services (see [Honest status](#honest-status-what-was-and-was-not-verified)).

## What it does

- **Fetches a pull request** from GitHub (token or GitHub App), including the diff. If GitHub gives only part of the
  diff, the analysis says so and marks itself *incomplete*. It never pretends a partial diff is the whole PR.
- **Runs deterministic tools first** (no AI): ESLint, a secret scan, a pattern scan for risky code, an optional Semgrep.
- **Lets an AI agent investigate**: Gemini may ask to read code, search, or verify a quote. *Your backend* checks and
  runs each request. Gemini never runs anything.
- **Checks every claim against the diff.** A finding must quote real changed code, or it is thrown away.
- **Scores the risk** from 0 to 100 with a documented formula you can read and explain.
- **Shows everything in a dashboard**: risk gauge, severity/confidence charts, findings with evidence, the full tool
  timeline, history, Markdown/JSON export, dark and light themes.
- **Keeps a human in charge.** You approve findings; publishing to GitHub is a separate explicit step with a preview
  and a confirmation. It never merges, never pushes commits, never edits files.
- **Has a demo mode** that works with no GitHub or Gemini credentials (clearly labelled DEMO).

## The dashboard

Dark-first, with a light theme (toggle in the top bar). Highlights:

- **Collapsible sidebar** with live runtime status (backend, Gemini, GitHub). Press `[` to collapse it.
- **Command palette**: `Ctrl/Cmd + K` jumps to any page, runs a demo scenario, or opens a recent analysis.
- **Overview** with KPIs, a risk trend across recent analyses, a severity donut, and integration readiness.
- **Analysis page** with the glowing agent pipeline, a radial risk gauge, score breakdown, and findings with evidence.
- **Findings inbox** that gathers findings from your most recent analyses (built from the existing API).
- **Agent timeline** showing every step, tool call (baseline vs model), blocked request, duration and tokens.
- **Integrations** page for Gemini, GitHub, webhooks and Semgrep, with a live GitHub rate-limit check.
- Loading skeletons, empty states, and layouts that work from phone to desktop.

Preview the production build against a running backend: `cd frontend && npm run build && npm run preview` (port 4173).

## Screenshots

The deployment workflow was verified from pull request merge through GitHub Actions and Render auto-deploy.

### Pull request merged

![GitHub merge](/docs/screenshots/github-merge.png)

### Merge status and branch checks

![GitHub merge successful](/docs/screenshots/github-merge-successful.png)

### GitHub Actions run

![GitHub Actions successful workflows](/docs/screenshots/github-actions-run.png)

### Render auto-deploy

![Render auto-deploy successful](/docs/screenshots/render-auto-deploy.png)

## Architecture

```
 Browser (React dashboard)                       GitHub                    Gemini API
        |  JSON over HTTPS                          ^   |                       ^
        v                                           |   | webhooks              | tool requests / findings
 +--------------------------- Express backend ------+---v----------------------+------------------+
 |  middleware: auth token, rate limits, CORS, validation, error handling, redaction               |
 |                                                                                                  |
 |  routes -> controllers -> services -> AGENT ORCHESTRATOR (state machine)                         |
 |                                          |                                                       |
 |             1 ingest --> 2 baseline tools --> 3 investigate loop --> 4 synthesize --> 5 score    |
 |             (GitHub)    (ESLint, secrets,     (model asks, WE        (model writes   (formula)   |
 |                          patterns, Semgrep)    validate + run)        findings; we                |
 |                                                                       verify each)               |
 +---------------------------------------------+--------------------------------------------------+
                                               |
                                         PostgreSQL (repositories, pull requests, analysis runs,
                                         agent steps, tool executions, findings, review decisions)
```

More detail: [ARCHITECTURE.md](ARCHITECTURE.md), [AGENT_DESIGN.md](AGENT_DESIGN.md).

## Technologies and why

| Choice | Why (in plain words) |
|---|---|
| **React + Vite + Tailwind + Lucide** | Fast to build a clean, responsive dashboard; Tailwind keeps styling next to the markup. |
| **Node.js + Express** | Small and widely used. The whole backend is plain JavaScript modules, easy to read top to bottom. |
| **PostgreSQL + `pg`** | A real relational database, so findings, runs and decisions have proper keys and constraints. `pg` is the plain driver: you see every SQL query. |
| **`@google/genai`** | Google's official SDK; supports function (tool) calling and JSON output. |
| **ESLint (run in a child process)** | A real, trusted linter that only *parses* code. Isolated so a hostile file cannot hurt the server. |
| **`node:test` + Vitest** | Node's built-in test runner for the backend (nothing extra to learn); Vitest for the frontend. |
| **GitHub Actions** | CI that runs lint, tests and the evaluation on every push. |

## Prerequisites

- **Node.js 22** (tested) from <https://nodejs.org>. Node 20 should work but was not tested.
- **Git** and **VS Code** (<https://code.visualstudio.com>).
- **PostgreSQL 16** for real use (or Neon's free hosted one). *Not needed for the zero-setup demo.*
- Optional: a **Gemini API key** and a **GitHub token** (see below).

## Quick start: try the demo in 2 minutes (nothing else to install)

```bash
npm run install:all          # installs backend and frontend packages
npm run dev:backend:memory   # terminal 1: backend with a throw-away in-memory database
npm run dev:frontend         # terminal 2: dashboard on http://localhost:5173
```

Open <http://localhost:5173>, click **Try the demo**, then **Run** on a sample. Memory mode forgets everything
when you stop the server and is refused in production. For real use, set up PostgreSQL below.

## Full setup (with PostgreSQL)

### 1. VS Code

1. Open the project folder: `File > Open Folder > pr-risk-analyzer`.
2. Accept the "Install recommended extensions" prompt (ESLint, Tailwind CSS IntelliSense).
3. Open the integrated terminal: ``View > Terminal`` (or Ctrl+`). Open two terminals with the **+** button.

### 2. Install PostgreSQL (no Docker)

- **Windows:** download the installer from <https://www.postgresql.org/download/windows/>, remember the
  password you set for the `postgres` user, keep port `5432`. Then open **SQL Shell (psql)**.
- **macOS:** `brew install postgresql@16 && brew services start postgresql@16`, then `psql postgres`.
- **Ubuntu / WSL:** `sudo apt install postgresql && sudo service postgresql start`, then `sudo -u postgres psql`.
- **No install at all:** create a free database on a hosted provider such as Neon and copy its connection string
  (then set `DATABASE_SSL=true`).

In `psql`, create a user and database:

```sql
CREATE USER prr WITH PASSWORD 'choose-a-password';
CREATE DATABASE prr OWNER prr;
```

### 3. Configure the backend

```bash
cd backend
cp .env.example .env         # Windows PowerShell: copy .env.example .env
```

Edit `backend/.env` and set at least:

```
DATABASE_URL=postgresql://prr:choose-a-password@localhost:5432/prr
```

Every other value is optional. **Never put real keys in source code or commit `.env`** (it is in `.gitignore`).

### 4. Create the tables and sample data

```bash
npm run migrate              # creates all tables (safe to run again)
npm run seed                 # optional: loads the 3 DEMO analyses
```

### 5. Start everything

```bash
# terminal 1 (inside backend/)
npm run dev                  # API on http://localhost:4000

# terminal 2 (inside frontend/)
npm run dev                  # dashboard on http://localhost:5173
```

If you set `API_TOKEN`, open **Settings** in the dashboard and paste the same value.

## Configure Gemini

1. Open <https://aistudio.google.com> and create an API key.
2. Put it in `backend/.env` as `GEMINI_API_KEY=...`. Do not paste it anywhere else.
3. `GEMINI_MODEL` defaults to `gemini-2.5-flash`. Model names change, so check AI Studio for the current list.

Without a key, analyses still run using the deterministic tools only, and the report says the AI was not used.
Be aware: **enabling the AI sends the changed code to Google's API.** For private repositories the app asks for an
explicit confirmation first, and webhooks never send private code to the AI automatically.

## Connect GitHub

**Option A: a token (easiest).** On GitHub: `Settings > Developer settings > Personal access tokens > Fine-grained
tokens`. Choose only the repositories you want. Permissions: *Pull requests: Read*, *Contents: Read*,
*Metadata: Read*. Add *Pull requests: Write* **only if** you want to publish review comments. Put it in
`GITHUB_TOKEN`. (GitHub's menus change, so follow their current docs if the names differ.)

**Option B: a GitHub App.** Create an app with the same permissions, generate a private key, then set
`GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY` (the `.pem` contents with line breaks written as `\n`). Install the app on
your repository. The backend signs a short-lived JWT and exchanges it for an installation token.

**Webhooks (optional).** Set a long random `GITHUB_WEBHOOK_SECRET`, then in the app/repository settings add a webhook
to `https://<your-backend>/api/webhooks/github`, content type `application/json`, event **Pull requests**. The
backend verifies GitHub's signature on every request. By default a webhook does *nothing* except acknowledge it; set
`AUTO_ANALYZE_ON_WEBHOOK=true` to start analyses automatically. A webhook can never publish anything.
GitHub cannot reach `localhost`, so test webhooks against a deployed backend or a tunnel.

## Demo mode

`Analyze > Demo mode` runs three built-in sample pull requests. The **tools run for real** on the sample code; only
the AI steps are **scripted** (no Gemini). Everything demo is labelled `DEMO`: in the UI, the database
(`mode = 'demo'`), the API, and exported reports. Demo analyses can never be published to GitHub. The injection demo
shows the safety design: the scripted "AI" obeys a planted comment and says *no issues*, tries a forbidden tool
(rejected and logged), and yet the deterministic tools still report the real problems.

## Run the tests

```bash
cd backend && npm test               # backend: in-memory Postgres, no accounts needed
cd backend && TEST_DATABASE_URL=postgresql://prr:pw@localhost:5432/prr_test npm test   # against a real Postgres
cd frontend && npm test              # UI tests against the real backend
npm run lint                         # from the project root: ESLint for both
cd backend && npm run eval           # evaluation on planted bugs (no AI, no cost)
```

No test calls GitHub or Gemini: both are replaced by fakes. See [TESTING.md](TESTING.md).

## Troubleshooting

| Problem | Fix |
|---|---|
| `Invalid configuration: DATABASE_URL is required` | Set `DATABASE_URL` in `backend/.env`, or use `npm run dev:memory`. |
| `ECONNREFUSED 127.0.0.1:5432` | PostgreSQL is not running. Start the service (see install step). |
| `password authentication failed` | The user/password in `DATABASE_URL` does not match what you created in psql. |
| Dashboard says "Cannot reach the backend" | Start the backend (`npm run dev` in `backend/`). It must be on port 4000. |
| Dashboard says "needs an API token" | Paste the backend's `API_TOKEN` on the **Settings** page. |
| `github_not_configured` | Add `GITHUB_TOKEN`, or use demo mode. |
| `github_rate_limited` | Wait until the reset time shown in the message, or use a token. |
| `llm_auth_error` in an analysis | The Gemini key is wrong or not allowed for that model. The analysis still shows tool findings. |
| Analysis is `partial` | Read the yellow notices on the analysis page: incomplete diff, AI stopped early, or a tool timed out. |
| `Cannot find module` after pulling changes | Run `npm run install:all` again. |
| CORS error in the browser console | Add the frontend's address to `CORS_ORIGINS` and restart the backend. |
| SSL error with a hosted database | Set `DATABASE_SSL=true` (or `no-verify` if the certificate check fails). |

## Deploy (no Docker)

**1. Database.** Create a managed PostgreSQL (for example on Neon). Copy the connection string.

**2. Backend on Render.** New Web Service from your Git repository, runtime **Node**, root directory `backend`,
build command `npm ci`, start command `npm start`, health check `/api/health`. Environment variables (see
`render.yaml`): `NODE_ENV=production`, `DATABASE_URL`, `DATABASE_SSL=true`, `API_TOKEN` (16+ characters; Render can
generate one), `CORS_ORIGINS` (your Vercel address), `MIGRATIONS_DIR=../database/migrations`, and optionally
`GEMINI_API_KEY`, `GITHUB_TOKEN`, `GITHUB_WEBHOOK_SECRET`. Migrations run automatically at start. In production
the server **refuses to start** without a strong `API_TOKEN`, with `DB_MODE=memory`, or with `CORS_ORIGINS=*`.

**3. Frontend on Vercel.** Import the repository, set the root directory to `frontend`, add
`VITE_API_URL=https://<your-render-service>.onrender.com`, deploy. (`frontend/vercel.json` already routes all paths
to the app.) Then open the site, go to **Settings** and paste the `API_TOKEN`.

Free-tier notes: Render's free web services sleep when idle, so the first request after a pause can take about a
minute. Running analyses live in the server's memory, so a restart marks unfinished ones as failed (you can start
them again). Check each provider's current free-plan limits.

## Learn how it works

### What "agentic AI" means here

A plain "LLM wrapper" sends code to a model and prints the answer. This project is *agentic* because the model works
in a **loop with tools**: it looks at the situation, **chooses** an action (read a file, search, verify a quote),
sees the **result**, and decides what to do next, until it has enough evidence. Around that loop, the backend adds
the things that make an agent trustworthy: a state machine, hard limits, an allowlist, validation, and evidence checks.

### How tool calling works

You describe your tools to Gemini (name, purpose, argument schema). Gemini can reply with a *function call request*
such as "run `read_diff` with `{path: 'a.js'}`". That is only text. **Your backend** decides whether the tool is
allowed, validates the arguments, runs it (with a timeout), records it in the database, and sends the result back.
The model never executes anything.

### What the orchestrator does

`backend/src/agent/orchestrator.js` runs the state machine
`queued > ingesting > baseline > investigating > synthesizing > scoring > done`, enforces the limits (max iterations,
max tool calls, max tokens, timeouts, max forbidden-tool attempts), records every step and tool call, and degrades
gracefully (for example, an invalid API key gives a `partial` result that still contains tool findings).

### How evidence validation works

- Tool findings are *deterministic*: same code, same result, tied to a changed line. Status **confirmed**.
- The model must return JSON where each finding includes the **exact code** it is talking about. The backend looks
  for that quote on the added lines. Found on the claimed line: kept. Found on exactly one other line: the line number is
  corrected. Not found: **discarded and counted**. So a made-up finding or a wrong line number cannot reach you.
- The model cannot suppress tool findings and cannot give itself a high severity: high needs high confidence **and**
  the file must have been inspected with tools.
- A model-only finding is at best **likely**; if it was not inspected or the model was unsure it is **unverified**.

### How risk scoring works

`points = severity points x verification factor x confidence factor x impact multiplier`, then
`score = round(100 x (1 - e^(-total points / 60)))`. Tables and a worked example are in the app (**How scoring works**)
and in [AGENT_DESIGN.md](AGENT_DESIGN.md). It is deterministic and clearly a heuristic.

### How this differs from a basic LLM wrapper

| LLM wrapper | This project |
|---|---|
| One prompt, one answer | A bounded loop of model requests and real tool results |
| Trusts whatever the model says | Verifies every claim against the diff; rejects invented lines and files |
| No record of how it got there | Every step and tool call stored and shown in a timeline |
| Prompt text is the only "security" | Allowlist, argument validation, timeouts, isolation and limits enforced in code |
| Model decides everything | Deterministic tools always run, and a person approves anything posted |

### How to explain it in an SDE interview

1. **Problem:** AI code review is useful but unreliable (invented line numbers, false alarms, prompt injection).
2. **Design:** deterministic tools as ground truth + a bounded agent loop + strict verification + human approval.
3. **Backend skills:** REST API design, validation, centralized errors, PostgreSQL schema/migrations/transactions,
   background jobs, rate limiting, webhook signature verification, GitHub rate-limit handling.
4. **Security thinking:** untrusted input everywhere (diffs, filenames, tool output), allowlisted tools, isolated
   subprocess with an empty environment, secret masking, no secrets in the frontend bundle, explicit consent for private repos.
5. **Testing:** 90+ backend tests, fakes for GitHub/Gemini, prompt-injection cases, and a small evaluation with
   measured recall/precision (and honest limits).
6. **Trade-offs you can discuss:** in-process job queue vs a real queue, one shared API token vs user accounts,
   line-based scanners vs data-flow analysis, free-tier limits.

### Important trade-offs and limitations

- **Not exhaustive.** Tools miss what they cannot see; the AI can miss or invent things (the checks catch invented
  *code references*, not wrong *reasoning*).
- **The AI sees the diff and the files you let it read, not the whole repository.**
- **Scanners are simple.** The pattern scan is line-based regex (like a tiny Semgrep) and will have false positives and misses.
- **Jobs run inside the server process.** One instance only; a restart fails unfinished analyses. A real queue
  (BullMQ, pg-boss) is the next step for scale.
- **One shared API token**, no user accounts or per-user permissions.
- **Code goes to a third party** (Google) when the AI is enabled. Read Google's data-use terms for the API tier you use.
- Free-tier hosting sleeps and has limits.

## Honest status: what was and was not verified

**Verified by running it (in the build sandbox):**
- Backend test suite: **90 tests pass**, on both an in-memory Postgres and a real PostgreSQL 16.
- Frontend: **25 tests pass**, including UI journeys rendered in a simulated browser (jsdom) against the real backend;
  production build succeeds; ESLint is clean in both packages. The redesigned dashboard was also screenshotted in a real
  headless Chrome (desktop and mobile, dark and light) and inspected by eye. Other browsers were not tried.
- Migrations, queries, JSONB columns and constraints behave identically on both database engines.
- The evaluation (tools only): 14 of 17 planted issues found, 0 false alarms on 2 clean PRs (see [TESTING.md](TESTING.md)).
- The agent loop, allowlist, limits, timeouts, incomplete-diff handling and injection demo, end to end.

**NOT verified (needs you, with real credentials):**
- **Real Gemini calls.** The SDK usage was written against the SDK's published type definitions and tested with a
  fake client. Model names/behaviour may differ; no Gemini evaluation was run.
- **Real GitHub calls.** The client is tested against a fake `fetch` (pagination, rate limits, retries, App JWT signing,
  review payloads), never against `api.github.com`. Real webhook delivery was not tested.
- **Semgrep** is tested with a fake executable only.
- **Deployment** to Render/Vercel and the `render.yaml`/`vercel.json` files were not exercised.
- **Other browsers and devices**: only headless Chrome was used. No automated accessibility audit (keyboard and ARIA basics were built in and unit-tested).
- Windows and macOS, Node 20, and load/performance testing.
- Known advisory: ESLint's dependency `minimatch` has a denial-of-service advisory with no upstream fix; see [SECURITY.md](SECURITY.md).

## Project structure

```
backend/src/
  config/       environment loading and validation
  routes/ controllers/ validators/ middleware/   the HTTP layer
  services/     analysis, publishing, reports, ingestion
  agent/        orchestrator, tools/, findings checks, risk score, prompts, secrets
  integrations/ GitHub client, Gemini provider, scripted provider, webhook signature
  database/     pool, migrations runner, store (all SQL), seed
  demo/         the three demo pull requests
  utils/        diff parsing, logging with redaction, errors, validation
backend/tests/  90 tests          database/migrations/  SQL schema
evaluation/     planted-bug sample PRs, runner, baseline
frontend/src/   pages, components, hooks, services, utils
.github/workflows/ci.yml
```
