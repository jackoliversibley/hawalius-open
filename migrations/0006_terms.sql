-- Sign-up: people agree to the Terms and the Privacy Policy before using Hawalius. We keep which
-- version they agreed to and when, so a new version asks them again.
ALTER TABLE login_codes ADD COLUMN terms_version TEXT NOT NULL DEFAULT '';
ALTER TABLE login_codes ADD COLUMN terms_accepted_at INTEGER;
