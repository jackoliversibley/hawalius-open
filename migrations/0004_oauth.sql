-- Connecting Hawalius to Claude (or another MCP client) with OAuth (worker/oauth/). A client registers itself, the
-- person types their login code on /oauth/authorize, and the client gets tokens for /mcp. Only HMACs of the codes
-- and tokens are stored, keyed with SESSION_SECRET, like the login codes.
CREATE TABLE oauth_clients (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL DEFAULT '',
  redirect_uris TEXT NOT NULL,            -- JSON array, matched exactly
  secret_hash TEXT,                       -- null for a public client (PKCE only)
  created_at INTEGER NOT NULL
);
-- One row per authorisation code, access token or refresh token. who is a login code's id, or "admin";
-- code_hash is that login code's hash when the grant was made, so giving someone a new code, turning it off or
-- deleting it ends every connection made with the old one.
CREATE TABLE oauth_grants (
  hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('code', 'access', 'refresh')),
  client_id TEXT NOT NULL,
  who TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  data TEXT NOT NULL DEFAULT '{}',        -- a code's PKCE challenge and redirect_uri
  expires_at INTEGER NOT NULL
);
CREATE INDEX oauth_grants_who ON oauth_grants(who);
CREATE INDEX oauth_grants_expires ON oauth_grants(expires_at);
