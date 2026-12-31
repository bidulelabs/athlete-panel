-- Athlete Panel 0.22.0, private operator session only. Supply the panel activity
-- UUID as psql variable activity_id. Use a fresh session with SELECT access.
-- Outputs are counts only. Keep even these counts private.
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '20s';

-- 1. Check the requested identity, the shared activity and its private window.
-- A workout's identity label can differ from its last accepted window label.
SELECT count(*) AS apple_identities,
       count(*) FILTER (WHERE i.deleted) AS withdrawn,
       count(*) FILTER (WHERE i.issues <> '{}'::jsonb) AS with_workout_issues,
       count(*) FILTER (WHERE a.deleted) AS inactive_activities,
       count(*) FILTER (WHERE v.id IS NOT NULL AND NOT v.deleted) AS visible_activities,
       count(*) FILTER (WHERE a.data->>'averageHeartRateBpm' IS NOT NULL) AS with_summary_hr,
       count(*) FILTER (WHERE src.excluded) AS identity_source_excluded,
       count(w.workout_uuid) AS private_windows,
       count(*) FILTER (WHERE w.workout_uuid IS NOT NULL AND w.recording_source IS NULL) AS unnamed_windows,
       count(*) FILTER (WHERE w.workout_uuid IS NOT NULL AND w.recording_source IS DISTINCT FROM i.recording_source) AS label_disagreements,
       count(*) FILTER (WHERE ws.name IS NOT NULL AND NOT ws.excluded) AS included_window_sources,
       count(*) FILTER (WHERE w.sport IN ('running','cycling','hiking','walking')) AS eligible_sports,
       count(*) FILTER (WHERE w.ended_at > w.started_at) AS positive_windows
FROM apple_health.workouts i
LEFT JOIN apple_health.workout_windows w ON w.workout_uuid = i.uuid
LEFT JOIN apple_health.sources src ON src.name = i.recording_source
LEFT JOIN apple_health.sources ws ON ws.name = w.recording_source
LEFT JOIN activity_records.records a ON a.kind = 'activity' AND a.id = i.activity_id::text
  AND a.data->>'provider' = 'apple-health'
LEFT JOIN activity_records.visible_records v ON v.kind = 'activity' AND v.id = a.id
WHERE i.activity_id = :'activity_id'::uuid;

-- 2. Compare physical attachments to the exact Apple read join before grant,
-- UI, and elapsed-window filtering. No label check on the sample at read time.
WITH attached AS (
  SELECT s.started_at, s.bpm,
         s.recording_source IS DISTINCT FROM w.recording_source AS wrong_label,
         NOT i.deleted AND src.name IS NOT NULL AND NOT src.excluded
           AND s.started_at >= w.started_at AND s.ended_at <= w.ended_at AS readable
  FROM apple_health.workouts i
  JOIN apple_health.workout_windows w ON w.workout_uuid = i.uuid
  JOIN apple_health.heart_rate_samples s ON s.workout_uuid = w.workout_uuid
  LEFT JOIN apple_health.sources src ON src.name = w.recording_source
  WHERE i.activity_id = :'activity_id'::uuid
), instants AS (
  SELECT started_at, min(bpm) = max(bpm) AS consistent
  FROM attached WHERE readable GROUP BY started_at
), spans AS (
  SELECT consistent AND lead(consistent) OVER by_time AS reliable,
         lead(started_at) OVER by_time - started_at AS gap
  FROM instants WINDOW by_time AS (ORDER BY started_at)
)
SELECT count(*) AS attached,
       count(*) FILTER (WHERE readable) AS reader_rows,
       count(*) FILTER (WHERE wrong_label) AS unexpected_label,
       (SELECT count(*) FROM instants WHERE NOT consistent) AS conflicting_instants,
       (SELECT count(*) FROM spans WHERE reliable AND gap <= interval '30 seconds') AS usable_intervals
FROM attached;

-- 3. Count current receiving states around the workout. The subset columns
-- overlap. Inspect before the 48 h sweep. Only sample times touching this
-- window are considered. No time-only match is implied.
WITH target AS (
  SELECT w.* FROM apple_health.workouts i
  JOIN apple_health.workout_windows w ON w.workout_uuid = i.uuid
  WHERE i.activity_id = :'activity_id'::uuid AND NOT i.deleted
), nearby AS (
  SELECT s.workout_uuid, s.recording_source, s.started_at, s.ended_at,
         s.started_at >= t.started_at AND s.started_at < t.ended_at
           AND s.ended_at <= t.ended_at AS inside,
         s.started_at = t.ended_at AS at_stop,
         s.recording_source = t.recording_source AS same_writer,
         s.workout_uuid = t.workout_uuid AS on_target,
         s.received_at > now() - interval '48 hours' AS fresh,
         src.name IS NULL AS unlisted, src.excluded
  FROM target t
  JOIN apple_health.heart_rate_samples s
    ON s.started_at <= t.ended_at AND s.ended_at >= t.started_at
  LEFT JOIN apple_health.sources src ON src.name = s.recording_source
), candidates AS (
  SELECT n.*, c.matches, c.supported, c.owns_match
  FROM nearby n
  CROSS JOIN LATERAL (
    SELECT count(*) AS matches, bool_or(m.workout_uuid = n.workout_uuid) AS owns_match,
           bool_and(m.sport IN ('running','cycling','hiking','walking')) AS supported
    FROM (
      SELECT w.workout_uuid, w.sport FROM apple_health.workout_windows w
      WHERE w.recording_source = n.recording_source
        AND tstzrange(w.started_at, w.ended_at, '[)') @> n.started_at
        AND n.ended_at <= w.ended_at
      LIMIT 2
    ) m
  ) c
)
SELECT count(*) FILTER (WHERE inside) AS fully_inside,
       count(*) FILTER (WHERE NOT inside) AS boundary_only_or_crossing,
       count(*) FILTER (WHERE at_stop) AS starts_at_stop,
       count(*) FILTER (WHERE inside AND same_writer) AS same_label,
       count(*) FILTER (WHERE inside AND unlisted) AS unlisted_source,
       count(*) FILTER (WHERE inside AND excluded) AS unexpected_excluded,
       count(*) FILTER (WHERE inside AND NOT on_target) AS attached_elsewhere,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND NOT fresh) AS expired_pending,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh) AS fresh_pending,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh AND NOT same_writer) AS fresh_other_label,
       count(DISTINCT recording_source) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh) AS fresh_pending_labels,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh AND matches = 0) AS fresh_no_window,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh AND matches >= 2) AS fresh_ambiguous,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh AND matches = 1 AND NOT supported) AS fresh_unsupported,
       count(*) FILTER (WHERE inside AND workout_uuid IS NULL AND fresh AND matches = 1 AND supported) AS fresh_unexpected_pending,
       count(*) FILTER (WHERE inside AND workout_uuid IS NOT NULL
         AND (matches <> 1 OR NOT supported OR NOT owns_match)) AS unexpected_attachment
FROM candidates;

-- 4. Inactive Strava activities with live windows near this start. This is
-- evidence of retention, not proof of a pairing with the requested workout.
WITH target AS (
  SELECT w.* FROM apple_health.workouts i
  JOIN apple_health.workout_windows w ON w.workout_uuid = i.uuid
  WHERE i.activity_id = :'activity_id'::uuid AND NOT i.deleted
), hidden AS (
  SELECT w.workout_uuid, t.started_at, t.ended_at
  FROM target t
  JOIN apple_health.workout_windows w ON w.workout_uuid <> t.workout_uuid
    AND w.started_at BETWEEN t.started_at - interval '30 seconds' AND t.started_at + interval '30 seconds'
  JOIN apple_health.workouts i ON i.uuid = w.workout_uuid AND NOT i.deleted
  JOIN activity_records.records a ON a.kind = 'activity' AND a.id = i.activity_id::text
    AND a.deleted AND a.data->>'provider' = 'apple-health'
  JOIN apple_health.sources src ON src.name = w.recording_source AND NOT src.excluded
  WHERE lower(btrim(w.recording_source)) = 'strava'
)
SELECT count(DISTINCT h.workout_uuid) AS nearby_hidden_windows,
       count(s.uuid) AS attached_to_hidden,
       count(s.uuid) FILTER (WHERE s.started_at >= h.started_at AND s.started_at < h.ended_at
         AND s.ended_at <= h.ended_at) AS hidden_inside_target
FROM hidden h
LEFT JOIN apple_health.heart_rate_samples s ON s.workout_uuid = h.workout_uuid;

ROLLBACK;
