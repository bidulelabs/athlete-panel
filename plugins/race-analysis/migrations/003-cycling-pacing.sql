-- Bike and rider setup, and the objective, for a cycling race. Race identity stays
-- owned by Training; this row hangs off the course the way terrain already does.
-- Mass, CdA and drivetrain loss are entries for one race, not a maintained athlete
-- measurement: a single figure would belong in the athlete profile and needs that
-- plugin's agreement. [ADR 056](../../../docs/decisions/056-cycling-pacing-model.md)
create table race_analysis.pacing (
  race_id uuid primary key references race_analysis.courses(race_id),
  total_mass_kg double precision not null check (total_mass_kg between 35 and 180),
  cda_square_meters double precision not null check (cda_square_meters between 0.15 and 0.65),
  drivetrain_loss_percent double precision not null check (drivetrain_loss_percent between 0 and 8),
  objective text not null check (objective in ('comfortable','recommended','fastest','arrive-by')),
  arrive_by_seconds integer check (arrive_by_seconds is null or arrive_by_seconds > 0),
  updated_at timestamptz not null default now(),
  check (objective <> 'arrive-by' or arrive_by_seconds is not null)
);
