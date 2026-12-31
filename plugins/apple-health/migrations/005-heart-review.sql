-- No existing series is approved by this migration. A withdrawal also prevents
-- automatic reattachment if a competing writer subsequently disappears.
ALTER TABLE apple_health.workout_windows
  ADD COLUMN heart_decision text,
  ADD COLUMN reviewed_writer text,
  ADD COLUMN mean_per_second boolean NOT NULL DEFAULT false,
  ADD CONSTRAINT heart_decision_valid CHECK (
    CASE WHEN reviewed_writer IS NULL
      THEN (heart_decision IS NULL OR heart_decision = 'withdrawn') AND NOT mean_per_second
      ELSE heart_decision IS NOT NULL AND heart_decision ~ '^[0-9a-f]{64}$'
    END
  );
