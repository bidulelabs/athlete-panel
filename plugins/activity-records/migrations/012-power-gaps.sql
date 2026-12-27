-- A coasting sample and a recording gap both read as zero watts in `watts`, which is what
-- the mean-maximal derivation wants: a gap is dead time on the bike either way. The race
-- review needs the difference. A section the recording never reached must read blank, and
-- must stop the work-capacity replay, rather than reading as 0 W that recovers the reserve
-- the rider never got back.
--
-- The indexes of the samples no power was recorded for, in the index space of the stored
-- (thinned) stream. Empty for a recording with no gaps, which is most of them, so this
-- stays small beside `watts`. Rows written before this column existed default to empty:
-- their gaps are not recoverable, and empty is what the review already assumed of them.
ALTER TABLE activity_records.power_streams
  ADD COLUMN unrecorded jsonb NOT NULL DEFAULT '[]'::jsonb;
