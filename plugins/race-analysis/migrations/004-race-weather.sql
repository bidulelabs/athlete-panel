-- The forecast a browser read for a cycling race, kept so the plan can say when it was
-- read and from which provider, and mark itself stale. The server never requests it: the
-- browser does, only once the owner turns it on there.
-- [ADR 069](../../../docs/decisions/069-race-weather-forecast.md)
create table race_analysis.race_weather (
  race_id uuid primary key references race_analysis.courses(race_id),
  provider text not null check (provider in ('open-meteo')),
  read_at timestamptz not null,
  latitude double precision not null check (latitude between -90 and 90),
  longitude double precision not null check (longitude between -180 and 180),
  hours jsonb not null
);
