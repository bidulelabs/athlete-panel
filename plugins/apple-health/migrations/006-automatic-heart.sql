-- A selected writer without an owner decision is an automatic match.
-- Keep earlier confirmations and withdrawals intact on upgrade.
ALTER TABLE apple_health.workout_windows
  ADD COLUMN heart_revision uuid NOT NULL DEFAULT gen_random_uuid(),
  DROP CONSTRAINT heart_decision_valid,
  ADD CONSTRAINT heart_decision_valid CHECK (
    CASE WHEN reviewed_writer IS NULL
      THEN (heart_decision IS NULL OR heart_decision = 'withdrawn') AND NOT mean_per_second
      ELSE heart_decision IS NULL OR heart_decision ~ '^[0-9a-f]{64}$'
    END
  );
