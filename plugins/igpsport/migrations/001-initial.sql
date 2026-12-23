CREATE SCHEMA IF NOT EXISTS igpsport;

-- Owner-visible import state. The account password never lives here; it stays in
-- the encrypted host setting, so a dump of this schema carries no credential.
CREATE TABLE igpsport.connection (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  account_label text,
  paused boolean NOT NULL DEFAULT false,
  last_sync_at timestamptz,
  imported_from date,
  imported_to date,
  last_run jsonb,
  last_error text
);
INSERT INTO igpsport.connection (singleton) VALUES (true) ON CONFLICT DO NOTHING;

-- Provider ride identity mapped to the internal activity, so replaying a ride
-- recovers the same record instead of creating a duplicate.
CREATE TABLE igpsport.rides (
  ride_id text PRIMARY KEY,
  -- Null while a listed ride could not be imported; the row then only records the
  -- attempts already spent, so sync stops retrying it and the page can report it.
  activity_id uuid UNIQUE,
  -- Identity of the recording itself, stable across copies of the same file, so a
  -- ride imported over USB and the same ride fetched by sync resolve to one activity.
  fit_identity text,
  fit_digest text,
  local_date date,
  imported_at timestamptz NOT NULL DEFAULT now(),
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  issue text,
  -- The walk over the ride list that last saw this ride. A history larger than one
  -- run can read holds its last page in a later run than its first, so the pass is
  -- what tells a ride the account still lists from one it has deleted.
  listed_pass uuid
);
CREATE INDEX igpsport_rides_local_date ON igpsport.rides (local_date);
CREATE UNIQUE INDEX igpsport_rides_fit_identity ON igpsport.rides (fit_identity)
  WHERE fit_identity IS NOT NULL;
