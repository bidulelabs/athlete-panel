-- Recorded power stays out of workspace, audit and agent payloads, the way trainer
-- samples already do. An activity row keeps its two summary watts figures; the
-- second-by-second recording and the table derived from it live only here.
CREATE TABLE activity_records.power_streams (
  activity_id text PRIMARY KEY,
  started_at timestamptz NOT NULL,
  sample_seconds integer NOT NULL CHECK (sample_seconds > 0),
  watts jsonb NOT NULL,
  -- Distance from the start at each sample, when the recording carries it. Needed to
  -- place a held power on a course section; null for a recording without it.
  distance_meters jsonb
);

-- The mean-maximal table, derived once at import. Plan and page reads use this table
-- and never the stream, so a long history stays cheap to read.
CREATE TABLE activity_records.power_curves (
  activity_id text PRIMARY KEY,
  local_date date NOT NULL,
  duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
  sample_seconds integer NOT NULL CHECK (sample_seconds > 0),
  mean_max jsonb NOT NULL,
  -- The same table over the part of the ride after the third hour, for rides long
  -- enough to measure durability instead of assuming it. Null for shorter rides.
  late_mean_max jsonb,
  has_distance boolean NOT NULL,
  -- Bumped when the derivation changes, so stored tables can be recognised as stale.
  model_version integer NOT NULL
);
CREATE INDEX activity_records_power_curves_local_date ON activity_records.power_curves (local_date);
