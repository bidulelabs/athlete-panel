-- Existing decisions were made by the owner. Never enroll them in automatic pairing.
ALTER TABLE activity_records.trainer_matches
  ADD COLUMN auto_workout_id text,
  ADD COLUMN auto_source text CHECK (auto_source IN ('trainer','garmin')),
  ADD COLUMN auto_link_method text CHECK (auto_link_method IN ('manual','automatic')),
  ADD COLUMN notice_id uuid,
  ADD CONSTRAINT automatic_ride_link CHECK (
    (auto_workout_id IS NULL AND auto_source IS NULL AND auto_link_method IS NULL AND notice_id IS NULL)
    OR (combined AND auto_workout_id IS NOT NULL AND auto_source IS NOT NULL)
  );
CREATE UNIQUE INDEX pending_ride_notices ON activity_records.trainer_matches(notice_id)
  WHERE notice_id IS NOT NULL;
