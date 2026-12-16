-- Site admins don't see people's trips. A trip's admins can let them in for 24 hours from the trip's
-- People page, for support. Every grant is kept here, so the trip's admins can see when and by whom.
CREATE TABLE support_access (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id TEXT NOT NULL,
  granted_by TEXT NOT NULL,   -- login code id of the Trip admin who allowed it
  reason TEXT NOT NULL,       -- why, in their words (a justification, and their code typed again)
  granted_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL -- set to now when ended early
);
CREATE INDEX support_access_trip ON support_access (trip_id, expires_at);
