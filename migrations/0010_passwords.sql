-- Passwords: admins, Trip admins and Collaborators sign in with email and password; Viewers and
-- shared codes keep login codes. A login code becomes a one-time invite for anyone who needs a password: using it
-- asks them to set one, after which the code stops working. A forgotten password: an admin sends a new code.
ALTER TABLE login_codes ADD COLUMN password_hash TEXT NOT NULL DEFAULT '';
ALTER TABLE login_codes ADD COLUMN password_due INTEGER NOT NULL DEFAULT 0; -- must set a password before going on
-- Everyone who can already change trips, or is an admin, sets a password at their next visit.
UPDATE login_codes SET password_due = 1
  WHERE shared = 0 AND (role = 'admin' OR id IN (SELECT code_id FROM trip_access WHERE level IN ('edit', 'admin')));
