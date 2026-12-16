-- Shared codes: an admin can make a code with no email and send it to whoever they like. Everyone
-- who signs in with it is the same account, with a name the admin gives it. Each device agrees to the Terms itself.
ALTER TABLE login_codes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0;
