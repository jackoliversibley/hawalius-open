-- Sign-in log: admins see how many sign-ins, from how many networks and countries. IP addresses are
-- personal data, so only a keyed hash of the network is kept (enough to count, not to read back). Kept 90 days.
CREATE TABLE sign_ins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  at INTEGER NOT NULL,
  code_id TEXT NOT NULL DEFAULT '',   -- who signed in; '' for a wrong code
  outcome TEXT NOT NULL,              -- ok, wrong or limited
  net TEXT NOT NULL DEFAULT '',       -- HMAC of the IPv4 address or IPv6 /64
  country TEXT NOT NULL DEFAULT ''    -- two letters, from Cloudflare
);
CREATE INDEX sign_ins_at ON sign_ins (at);
CREATE INDEX sign_ins_code ON sign_ins (code_id, at);
