WITH sports (workout_type, sport, subgroup) AS (
  VALUES
    ('tennis', 'racket_sports', 'tennis_v2'),
    ('rowing', 'water_sports', 'rowing_v2'),
    ('high_intensity_interval_training', 'fitness_equipment', 'hiit')
)
UPDATE activity_records.records AS record
SET revision = revision + 1, updated_at = now(),
  data = data || jsonb_build_object(
    'revision', revision + 1, 'sport', sports.sport, 'sportSubgroup', sports.subgroup,
    'sportResolution', 'resolved',
    'title', CASE WHEN sports.subgroup = 'hiit' AND data->>'title' = 'High intensity interval training'
      THEN 'HIIT' ELSE data->>'title' END
  )
FROM sports
WHERE record.kind = 'activity' AND NOT record.deleted AND data->>'provider' = 'apple-health'
  AND data->>'sportResolution' = 'unresolved'
  AND data#>>'{appleHealth,workoutType}' = sports.workout_type;
