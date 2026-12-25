-- Only the manager can publish effective state. Keep inactive rows across bundle changes.
CREATE TABLE host.plugin_activation (
  id text PRIMARY KEY,
  release text NOT NULL,
  enabled boolean NOT NULL,
  activated boolean NOT NULL,
  target boolean NOT NULL,
  operation_id uuid NOT NULL DEFAULT gen_random_uuid(),
  requested_at timestamptz NOT NULL DEFAULT now(),
  phase text NOT NULL DEFAULT 'idle' CHECK (phase IN
    ('idle','review','queued','migrating','permissions','failed-sql','failed-permissions','failed-validation'))
);
