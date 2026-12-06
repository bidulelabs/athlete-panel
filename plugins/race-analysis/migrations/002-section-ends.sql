alter table race_analysis.courses add column sections jsonb not null default '[]';

with stored as (
  select c.race_id, s.position, gen_random_uuid() as id,
    (s.section->>'toMeters')::double precision as to_meters,
    c.section_terrain -> (s.section->>'index') as terrain
  from race_analysis.courses c
  join race_analysis.assets a on a.id = c.asset_id
  cross join lateral jsonb_array_elements(a.analysis->'sections') with ordinality as s(section, position)
), per_course as (
  select race_id,
    jsonb_agg(jsonb_build_object('id', id, 'toMeters', to_meters) order by position) as sections,
    coalesce(jsonb_object_agg(id::text, terrain) filter (where terrain is not null), '{}'::jsonb) as section_terrain
  from stored
  group by race_id
)
update race_analysis.courses c
set sections = per_course.sections, section_terrain = per_course.section_terrain
from per_course
where per_course.race_id = c.race_id;
