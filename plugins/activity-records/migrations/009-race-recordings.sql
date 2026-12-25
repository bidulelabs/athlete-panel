-- Immutable payloads are shared by versions. Undo changes only the active race link.
CREATE TABLE activity_records.recording_data (
  digest text PRIMARY KEY,
  payload bytea NOT NULL CHECK (octet_length(payload) <= 16777216),
  coverage jsonb NOT NULL,
  first_ms bigint,
  last_ms bigint
);
CREATE TABLE activity_records.race_recordings (
  recording_id text PRIMARY KEY,
  digest text NOT NULL REFERENCES activity_records.recording_data(digest),
  garmin_key text
);
CREATE INDEX recording_garmin_key ON activity_records.race_recordings(garmin_key)
  WHERE garmin_key IS NOT NULL;
