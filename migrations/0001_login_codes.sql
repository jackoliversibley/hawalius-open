-- One row per login code (worker/gate/). A code's id is the person's user id: the owner of the trips they save.
-- The code itself is never stored, only its HMAC (worker/gate/codes.js).
CREATE TABLE login_codes (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  code_hash TEXT NOT NULL UNIQUE,
  active INTEGER NOT NULL DEFAULT 1,      -- 0 = turned off: the code no longer works and its sessions end
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  last_used_at INTEGER,
  uses INTEGER NOT NULL DEFAULT 0
);
