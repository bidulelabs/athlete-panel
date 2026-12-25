-- Recorded streams beside the watts, for reading one session's shape: speed against the
-- elevation profile, heart rate on the same time axis, and time in power and cadence.
-- [ADR 065](../../../docs/decisions/065-recorded-activity-streams.md) widens
-- [ADR 062](../../../docs/decisions/062-recorded-power-streams.md), which kept this row to
-- watts and distance alone. The table keeps its name: renaming it would churn three stacked
-- changes that already read it, and the name is recorded as historical in ADR 062.
--
-- Every series is one value per stored sample, so the row's own `sample_seconds` indexes all
-- of them, and null where the column is absent means the recording never carried that series
-- at all. A null *inside* a series is a sensor dropout and stays null: a reader draws a break,
-- never a zero. Watts alone keep the older convention of counting a dropout as nought, because
-- the mean-maximal table derived in the same write was defined on that and a power meter
-- reports coasting the same way.
ALTER TABLE activity_records.power_streams
  -- Beats per minute. Null inside the series is a dropout; zero is never a reading.
  ADD COLUMN heart_rate_bpm jsonb,
  -- Crank revolutions per minute. Zero is a real reading here: the rider is coasting.
  ADD COLUMN cadence_rpm jsonb,
  -- Metres per second over the ground. Zero is a real reading: the rider is stopped.
  ADD COLUMN speed_mps jsonb,
  -- Which lap each sample falls in, counted from zero, for a lap table beside the chart.
  -- Null for a recording the device marked no laps in.
  ADD COLUMN lap_index jsonb;
-- Metres above sea level at each sample. The stored route carries elevation too, but on points
-- of its own; this one sits on the sample grid, which is what lets a climb be read against the
-- speed and the heart rate at the same instant. Positions stay in activity_records.routes.
ALTER TABLE activity_records.power_streams ADD COLUMN elevation_meters jsonb;
