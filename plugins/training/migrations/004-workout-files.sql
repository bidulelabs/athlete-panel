CREATE TABLE training.files (
 id uuid PRIMARY KEY, name text NOT NULL, media_type text NOT NULL,
 size integer NOT NULL CHECK (size > 0 AND size <= 20971520),
 digest text NOT NULL, original bytea NOT NULL, thumbnail bytea,
 archived boolean NOT NULL DEFAULT false, revision integer NOT NULL DEFAULT 1,
 created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX files_listing ON training.files (archived,created_at DESC,id);
CREATE TABLE training.workout_files (
 workout_id text NOT NULL, file_id uuid NOT NULL REFERENCES training.files(id) ON DELETE RESTRICT,
 exercise_id text, exercise_name text,
 usage text NOT NULL CHECK (usage IN ('preparation','log')),
 UNIQUE NULLS NOT DISTINCT (workout_id, file_id, exercise_id, usage)
);
CREATE INDEX workout_files_usage ON training.workout_files(file_id);
-- Keep only link metadata for undo. A deliberate purge can make an undo unavailable.
CREATE TABLE training.file_history (
 change_id uuid NOT NULL, workout_id text NOT NULL, previous_links jsonb NOT NULL,
 PRIMARY KEY (change_id,workout_id)
);
