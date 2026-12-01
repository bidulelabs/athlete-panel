CREATE TABLE apple_health.workout_windows (
  workout_uuid uuid PRIMARY KEY REFERENCES apple_health.workouts (uuid) ON DELETE CASCADE,
  recording_source text,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL CHECK (ended_at >= started_at),
  sport text NOT NULL
);

CREATE INDEX workout_windows_range ON apple_health.workout_windows
  USING gist (tstzrange(started_at, ended_at, '[)'));

CREATE TABLE apple_health.heart_rate_samples (
  uuid uuid PRIMARY KEY,
  recording_source text NOT NULL,
  started_at timestamptz NOT NULL,
  ended_at timestamptz NOT NULL CHECK (ended_at >= started_at),
  bpm double precision NOT NULL CHECK (bpm > 0 AND bpm < 'Infinity'),
  received_at timestamptz NOT NULL DEFAULT now(),
  workout_uuid uuid REFERENCES apple_health.workout_windows (workout_uuid) ON DELETE CASCADE
);

CREATE INDEX heart_rate_by_source_time ON apple_health.heart_rate_samples (recording_source, started_at);
CREATE INDEX heart_rate_by_workout ON apple_health.heart_rate_samples (workout_uuid)
  WHERE workout_uuid IS NOT NULL;
CREATE INDEX heart_rate_unmatched_expiry ON apple_health.heart_rate_samples (received_at)
  WHERE workout_uuid IS NULL;
