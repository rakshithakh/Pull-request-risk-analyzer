-- PR Risk Analyzer: initial schema.
-- Plain SQL on purpose, so you can read every table. Applied by `npm run migrate`.

-- A GitHub repository we have analysed (demo repositories are flagged).
CREATE TABLE IF NOT EXISTS repositories (
  id             TEXT PRIMARY KEY,
  owner          TEXT NOT NULL,
  name           TEXT NOT NULL,
  full_name      TEXT NOT NULL,
  default_branch TEXT,
  is_demo        BOOLEAN NOT NULL DEFAULT FALSE,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_repositories_full_name UNIQUE (full_name)
);

-- One row per pull request (number is unique inside a repository).
CREATE TABLE IF NOT EXISTS pull_requests (
  id            TEXT PRIMARY KEY,
  repository_id TEXT NOT NULL REFERENCES repositories (id) ON DELETE CASCADE,
  number        INTEGER NOT NULL,
  title         TEXT NOT NULL,
  author        TEXT,
  base_ref      TEXT,
  head_ref      TEXT,
  head_sha      TEXT,
  html_url      TEXT,
  state         TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_pull_requests_repo_number UNIQUE (repository_id, number)
);

-- One analysis of one pull request at one commit. mode says whether it was a real
-- run or the built-in demo. risk_* are filled in at the end.
CREATE TABLE IF NOT EXISTS analysis_runs (
  id                 TEXT PRIMARY KEY,
  pull_request_id    TEXT NOT NULL REFERENCES pull_requests (id) ON DELETE CASCADE,
  head_sha           TEXT NOT NULL,
  mode               TEXT NOT NULL CHECK (mode IN ('live', 'demo')),
  status             TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'partial', 'failed')),
  current_step       TEXT NOT NULL,
  llm_used           BOOLEAN NOT NULL DEFAULT FALSE,
  llm_model          TEXT,
  llm_skipped_reason TEXT,
  incomplete         BOOLEAN NOT NULL DEFAULT FALSE,
  incomplete_reasons JSONB,
  risk_score         INTEGER,
  risk_category      TEXT,
  risk_breakdown     JSONB,
  summary            TEXT,
  iterations         INTEGER NOT NULL DEFAULT 0,
  tokens_used        INTEGER NOT NULL DEFAULT 0,
  error_code         TEXT,
  error_message      TEXT,
  metadata           JSONB,
  started_at         TIMESTAMPTZ,
  finished_at        TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_analysis_runs_pr_created ON analysis_runs (pull_request_id, created_at);
CREATE INDEX IF NOT EXISTS idx_analysis_runs_status ON analysis_runs (status);
CREATE INDEX IF NOT EXISTS idx_analysis_runs_created ON analysis_runs (created_at);

-- The agent's timeline: state changes, iterations and LLM calls, in order.
CREATE TABLE IF NOT EXISTS agent_steps (
  id          TEXT PRIMARY KEY,
  analysis_id TEXT NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  seq         INTEGER NOT NULL,
  kind        TEXT NOT NULL,
  name        TEXT NOT NULL,
  status      TEXT NOT NULL,
  detail      JSONB,
  duration_ms INTEGER,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_agent_steps_seq UNIQUE (analysis_id, seq)
);

-- Every tool call the agent made (or tried to make), with validated arguments and a
-- shortened result. Rejected calls are recorded too.
CREATE TABLE IF NOT EXISTS tool_executions (
  id             TEXT PRIMARY KEY,
  analysis_id    TEXT NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  seq            INTEGER NOT NULL,
  iteration      INTEGER NOT NULL,
  tool_name      TEXT NOT NULL,
  origin         TEXT NOT NULL,
  args           JSONB,
  status         TEXT NOT NULL CHECK (status IN ('ok', 'error', 'rejected', 'timeout')),
  result_summary TEXT,
  result         JSONB,
  error          TEXT,
  duration_ms    INTEGER,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_tool_executions_seq UNIQUE (analysis_id, seq)
);
CREATE INDEX IF NOT EXISTS idx_tool_executions_analysis ON tool_executions (analysis_id);

-- Findings. finding_key is the stable ID (same code => same ID).
CREATE TABLE IF NOT EXISTS findings (
  id                  TEXT PRIMARY KEY,
  analysis_id         TEXT NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  finding_key         TEXT NOT NULL,
  title               TEXT NOT NULL,
  severity            TEXT NOT NULL CHECK (severity IN ('critical', 'high', 'medium', 'low', 'informational')),
  confidence          TEXT NOT NULL CHECK (confidence IN ('high', 'medium', 'low')),
  category            TEXT NOT NULL,
  path                TEXT NOT NULL,
  line_start          INTEGER,
  line_end            INTEGER,
  evidence            JSONB NOT NULL,
  explanation         TEXT NOT NULL,
  impact              TEXT NOT NULL,
  recommendation      TEXT NOT NULL,
  suggested_fix       TEXT,
  verification_status TEXT NOT NULL CHECK (verification_status IN ('confirmed', 'likely', 'unverified', 'false_positive')),
  source              TEXT NOT NULL CHECK (source IN ('tool', 'llm', 'tool+llm')),
  tools               JSONB NOT NULL,
  reasoning_summary   TEXT,
  review_status       TEXT NOT NULL DEFAULT 'pending' CHECK (review_status IN ('pending', 'approved', 'dismissed')),
  review_note         TEXT,
  published_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_findings_analysis_key UNIQUE (analysis_id, finding_key)
);
CREATE INDEX IF NOT EXISTS idx_findings_analysis ON findings (analysis_id);
CREATE INDEX IF NOT EXISTS idx_findings_severity ON findings (severity);
CREATE INDEX IF NOT EXISTS idx_findings_path ON findings (path);

-- History of human decisions (the latest one is copied onto the finding).
CREATE TABLE IF NOT EXISTS review_decisions (
  id         TEXT PRIMARY KEY,
  finding_id TEXT NOT NULL REFERENCES findings (id) ON DELETE CASCADE,
  decision   TEXT NOT NULL CHECK (decision IN ('pending', 'approved', 'dismissed')),
  note       TEXT,
  decided_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_review_decisions_finding ON review_decisions (finding_id);

-- Reviews we posted to GitHub after a human approved them.
CREATE TABLE IF NOT EXISTS published_reviews (
  id               TEXT PRIMARY KEY,
  analysis_id      TEXT NOT NULL REFERENCES analysis_runs (id) ON DELETE CASCADE,
  github_review_id TEXT,
  head_sha         TEXT NOT NULL,
  comment_count    INTEGER NOT NULL,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
