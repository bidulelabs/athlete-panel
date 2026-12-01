UPDATE apple_health.workout_windows AS w
SET sport = sports.sport
FROM (VALUES
  ('tennis', 'racket_sports'),
  ('rowing', 'water_sports'),
  ('high_intensity_interval_training', 'fitness_equipment')
) AS sports(workout_type, sport)
WHERE w.sport = sports.workout_type;
