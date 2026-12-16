-- Each login code row is one person. They now have an email (optional for now, used later to match Google and
-- other sign-ins to the same person) and a role: "admin" people see every trip and open /admin, like ADMIN_CODE.
ALTER TABLE login_codes ADD COLUMN email TEXT NOT NULL DEFAULT '';
ALTER TABLE login_codes ADD COLUMN role TEXT NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'));
CREATE UNIQUE INDEX IF NOT EXISTS login_codes_email ON login_codes (lower(email)) WHERE email <> '';
