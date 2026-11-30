-- Multi-user mode (AUTH_MODE=github): users, server-side sessions, GitHub App installations,
-- and per-user ownership of analyses. In single-user mode these tables simply stay empty.

-- Created the first time someone signs in with GitHub ("sign-up" and "sign-in" are the same step).
CREATE TABLE IF NOT EXISTS users (
  id             TEXT PRIMARY KEY,
  github_user_id BIGINT NOT NULL,
  login          TEXT NOT NULL,
  name           TEXT,
  avatar_url     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_users_github_user_id UNIQUE (github_user_id)
);

-- Server-side sessions. Only a SHA-256 hash of the session token is stored, so a leaked database
-- cannot be used to impersonate anyone. csrf_token protects state-changing requests.
CREATE TABLE IF NOT EXISTS sessions (
  id_hash      TEXT PRIMARY KEY,
  user_id      TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  csrf_token   TEXT NOT NULL,
  user_agent   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires_at);

-- GitHub App installations (an installation = the app installed on one account or organization).
CREATE TABLE IF NOT EXISTS installations (
  id                   BIGINT PRIMARY KEY,
  account_login        TEXT NOT NULL,
  account_type         TEXT,
  repository_selection TEXT,
  suspended_at         TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Which installations a user is authorized to use. This comes from GitHub itself
-- (GET /user/installations) every time the user signs in; verified_at says when.
CREATE TABLE IF NOT EXISTS user_installations (
  user_id         TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  installation_id BIGINT NOT NULL REFERENCES installations (id) ON DELETE CASCADE,
  verified_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, installation_id)
);

-- Every analysis belongs to the user who started it (NULL only in single-user mode).
ALTER TABLE analysis_runs ADD COLUMN user_id TEXT REFERENCES users (id) ON DELETE CASCADE;
ALTER TABLE analysis_runs ADD COLUMN installation_id BIGINT;
CREATE INDEX IF NOT EXISTS idx_analysis_runs_user_created ON analysis_runs (user_id, created_at);

ALTER TABLE published_reviews ADD COLUMN published_by TEXT;
