-- weware.ai waitlist schema (D1 / SQLite)
CREATE TABLE IF NOT EXISTS waitlist (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
  created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  source        TEXT,
  referrer      TEXT,
  confirmed     INTEGER NOT NULL DEFAULT 0,
  confirmed_at  TEXT,
  confirm_token TEXT UNIQUE,
  ip_hash       TEXT,
  user_agent    TEXT,
  email_status  TEXT
);
CREATE INDEX IF NOT EXISTS idx_waitlist_created_at ON waitlist (created_at);
CREATE INDEX IF NOT EXISTS idx_waitlist_ip_hash ON waitlist (ip_hash, created_at);

-- One row per /api/join attempt, used for basic per-IP rate limiting.
CREATE TABLE IF NOT EXISTS join_attempts (
  ip_hash    TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS idx_join_attempts ON join_attempts (ip_hash, created_at);
