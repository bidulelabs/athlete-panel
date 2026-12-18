-- Keep measurements out of workspace, audit and agent payloads. Metrics are
-- the original nullable fields, even if a later edit saves a projected fact.
CREATE TABLE activity_records.trainer_rides (
  activity_id text PRIMARY KEY,
  heart_samples jsonb NOT NULL,
  metrics jsonb NOT NULL
);
CREATE TABLE activity_records.trainer_matches (
  trainer_id text NOT NULL REFERENCES activity_records.trainer_rides(activity_id),
  watch_id text NOT NULL,
  combined boolean NOT NULL,
  PRIMARY KEY (trainer_id, watch_id)
);
CREATE UNIQUE INDEX one_trainer_ride_per_watch ON activity_records.trainer_matches(watch_id) WHERE combined;

-- Keep both provider identities available to importers. All user-facing
-- projections agree, including after an Apple withdrawal or Garmin replay.
CREATE VIEW activity_records.visible_records AS
SELECT r.kind,r.id,r.revision,r.deleted,
  CASE WHEN t.activity_id IS NULL THEN r.data ELSE
    r.data || t.metrics || COALESCE((
      SELECT jsonb_object_agg(f.key,f.value ORDER BY w.id)
      FROM activity_records.trainer_matches m
      JOIN activity_records.records w ON w.kind='activity' AND w.id=m.watch_id AND NOT w.deleted
      CROSS JOIN LATERAL jsonb_each(w.data) f
      WHERE m.combined AND m.trainer_id=r.id AND w.data->>'sport'='cycling'
        AND t.metrics->f.key='null'::jsonb AND f.value<>'null'::jsonb
    ),'{}'::jsonb)
  END AS data
FROM activity_records.records r
LEFT JOIN activity_records.trainer_rides t ON r.kind='activity' AND t.activity_id=r.id
WHERE r.kind<>'activity' OR NOT EXISTS (
  SELECT 1 FROM activity_records.trainer_matches m WHERE m.watch_id=r.id AND m.combined
);
