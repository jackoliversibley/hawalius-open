-- Trip admins: a third level on a trip, above Collaborator. A trip admin may also choose who else is on
-- that trip and change its settings. SQLite can't change a CHECK, so the table is rebuilt with the same rows.
CREATE TABLE trip_access_new (
  code_id TEXT NOT NULL REFERENCES login_codes(id) ON DELETE CASCADE,
  trip_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('view', 'edit', 'admin')),
  PRIMARY KEY (code_id, trip_id)
);
INSERT INTO trip_access_new (code_id, trip_id, level) SELECT code_id, trip_id, level FROM trip_access;
DROP TABLE trip_access;
ALTER TABLE trip_access_new RENAME TO trip_access;
CREATE INDEX trip_access_trip ON trip_access(trip_id);
