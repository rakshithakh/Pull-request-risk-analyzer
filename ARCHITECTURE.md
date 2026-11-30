# Architecture

This document explains how the pieces fit together, in plain language.

## The big picture

```
React dashboard  --HTTPS/JSON-->  Express API  -->  services  -->  agent orchestrator
                                       |                 |                |
                                       |                 +--> PostgreSQL   +--> tools (ESLint, scanners, read-only helpers)
                                       |                                   +--> Gemini (asks for tools, writes findings)
                                       +--> GitHub (REST API, webhooks)
```

There are three kinds of code, kept apart on purpose:

1. **HTTP layer** (`routes/`, `controllers/`, `validators/`, `middleware/`): receives requests, validates input, returns JSON.
2. **Business layer** (`services/`, `agent/`): starts analyses, runs the agent, reviews findings, publishes.
3. **Outside world** (`integrations/`, `database/`): GitHub, Gemini and PostgreSQL. Each sits behind a small
   interface, so tests can replace it with a fake.

## Request life cycle

`request -> request id + access log -> helmet security headers -> CORS check -> rate limit -> (raw body for webhooks)
-> JSON body (100 KB max) -> API token check -> validator -> controller -> service -> response`.
Any error becomes one JSON shape: `{ "error": { "code", "message", "details?", "requestId" } }`. Unexpected errors
return a generic message and are logged (with secrets removed), never with a stack trace to the client.

## Starting an analysis

1. `POST /api/analyses` is validated (names, number). The backend fetches the pull request from GitHub **first**, so
   problems like "not found" or "rate limited" come back immediately as proper HTTP errors.
2. Repository and pull request rows are upserted. If the same commit is already being analysed, the API answers `409`.
3. An `analysis_runs` row (`queued`) is created and the API answers `202` with its ID.
4. The job goes to a small in-process queue (at most 2 run at once) and the orchestrator runs it in the background.
5. The dashboard polls `GET /api/analyses/:id` every 1.5 s and shows progress until the status is final.

## The agent (summary)

`queued > ingesting > baseline > investigating > synthesizing > scoring > done` (or `failed`). Full details,
including limits and how each is enforced, are in [AGENT_DESIGN.md](AGENT_DESIGN.md).

## Data model

| Table | Purpose | Notes |
|---|---|---|
| `repositories` | A GitHub repository (or a demo one) | unique `full_name` |
| `pull_requests` | A PR in a repository | unique `(repository_id, number)` |
| `analysis_runs` | One analysis of one commit | `mode` (`live`/`demo`), `status`, risk fields, flags for incomplete diffs, LLM use, token count |
| `agent_steps` | The ordered timeline (state changes, AI calls) | unique `(analysis_id, seq)` |
| `tool_executions` | Every tool call, including rejected ones | validated args, short result, status, duration |
| `findings` | The findings | `finding_key` is the stable ID; unique `(analysis_id, finding_key)`; CHECK constraints on severity, confidence, verification |
| `review_decisions` | History of human decisions | latest copied onto the finding |
| `published_reviews` | What was posted to GitHub | commit SHA and comment count |
| `schema_migrations` | Which migrations ran | |

All rows cascade-delete from their repository. Foreign keys, CHECK constraints and unique constraints do the
integrity work, so the database refuses impossible values even if the code has a bug. JSON columns (`evidence`,
`tools`, `risk_breakdown`, `metadata`) hold flexible parts; everything you filter on is a normal column.
Secrets are never stored: GitHub and Gemini credentials only exist in environment variables.

`database/migrations/*.sql` are plain SQL files applied in order, once each, inside a transaction, by
`npm run migrate` (or automatically at start-up, controlled by `AUTO_MIGRATE`).

## Stable finding IDs

`F-` + the first 10 hex characters of `sha256(repo | file | category | normalized code line)`. The same code gives the
same ID in every analysis, so you can recognise a repeated finding. Duplicates inside one analysis are merged.

## Why these design choices

- **State lives in the database.** The dashboard reads the same rows the agent writes, so progress is visible live and
  survives page reloads.
- **In-process queue.** Simple and understandable. The trade-off (one instance, restart fails running jobs) is explicit.
  On start-up the server marks unfinished runs as failed instead of leaving them "running" forever.
- **One store module for all SQL.** Every query uses `$1, $2` parameters, so input can never change the query shape.
- **Fakes at the boundaries.** `FakeGitHub`, `ScriptedProvider` and the in-memory database make the whole system testable
  without paid or flaky services.
- **No Docker.** PostgreSQL is installed locally or hosted. The in-memory mode exists only to try the demo.
