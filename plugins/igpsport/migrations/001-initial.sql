CREATE SCHEMA IF NOT EXISTS igpsport;

-- Owner-visible import state. Credentials never live here; they stay in the
-- encrypted host setting so a dump of this schema carries no secret.
CREATE TABLE igpsport.connection (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  account_label text,
  auth_mode text CHECK (auth_mode IN ('refresh-token', 'stored-password')),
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
  activity_id uuid NOT NULL UNIQUE,
  -- Device identity of the recording (serial number and creation time). It is
  -- stable across copies of the same file, so a ride imported by hand and the
  -- same ride fetched by sync resolve to one activity.
  fit_identity text,
  fit_digest text,
  local_date date,
  imported_at timestamptz NOT NULL DEFAULT now(),
  issue text
);
CREATE INDEX igpsport_rides_local_date ON igpsport.rides (local_date);
CREATE UNIQUE INDEX igpsport_rides_fit_identity ON igpsport.rides (fit_identity)
  WHERE fit_identity IS NOT NULL;
