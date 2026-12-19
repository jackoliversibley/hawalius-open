-- Twin login codes. A code with a person signs in as that person's account: the same trips, countries, journal and music.
-- Empty means the code is its own account, as before. Each code keeps its own name, password and sign-ins.
ALTER TABLE login_codes ADD COLUMN person TEXT NOT NULL DEFAULT '';
