ALTER TABLE users ADD COLUMN email TEXT;
CREATE TABLE IF NOT EXISTS reset_codes (
  username TEXT NOT NULL,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  used INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_reset_user ON reset_codes(username);
