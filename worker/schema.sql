CREATE TABLE IF NOT EXISTS users (
  username TEXT PRIMARY KEY,
  pass_sha256 TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'admin',
  updated_at INTEGER NOT NULL
);
INSERT OR IGNORE INTO users (username, pass_sha256, role, updated_at)
VALUES ('admin', '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9', 'admin', unixepoch());
