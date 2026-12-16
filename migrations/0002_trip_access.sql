-- Who may see or edit which trip (worker/gate/access.js). The admin and a trip's owner always may; anyone else
-- needs a row here. trip_id is a trip's id, built-in (trips/*.json) or saved (trips/<id>.json in R2).
CREATE TABLE trip_access (
  code_id TEXT NOT NULL REFERENCES login_codes(id) ON DELETE CASCADE,
  trip_id TEXT NOT NULL,
  level TEXT NOT NULL CHECK (level IN ('view', 'edit')),
  PRIMARY KEY (code_id, trip_id)
);
CREATE INDEX trip_access_trip ON trip_access(trip_id);
