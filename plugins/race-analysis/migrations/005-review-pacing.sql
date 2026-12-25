-- The pacing plan as it stood when a race review was started, frozen in the same
-- transaction that creates the review. A race review already freezes the race plan
-- (`review.planned`) so that later edits cannot rewrite history; the power axis of the
-- review needs the same of the pacing plan, which carries the section targets, the
-- critical-power model and the forecast those targets were solved with.
--
-- One row per race: starting the review again replaces it, and a row whose review_id no
-- longer names the race's review is ignored.
-- [ADR 070](../../../docs/decisions/070-frozen-pacing-review.md)
create table race_analysis.review_pacing (
  race_id uuid primary key references race_analysis.courses(race_id),
  review_id uuid not null,
  frozen_at timestamptz not null,
  course_revision integer not null,
  course_meters double precision not null,
  plan jsonb not null,
  forecast jsonb
);
