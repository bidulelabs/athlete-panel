# 024: Race-day timing in the race plan

## Record

Status: accepted. Recorded on: 2026-11-21.

Status basis: accepted and shipped in [v0.6.0](../changelog.md#v060-2026-12-01) (2026-12-01), implementing [issue #122](https://github.com/bidulelabs/athlete-panel/issues/122), with race lessons added in [v0.8.0](../changelog.md#v080-2026-12-04) (2026-12-04).

## Context

Race day needs a start time, cutoffs and aid stations to give arrivals, margins and moving time, and later nutrition and what to carry. They belong to one race and change with its plan.

## Decision and rationale

Store the start time, the finish cutoff and the aid stations as fields of the [race plan record](023-race-plan-record.md), not as new record kinds or a Race analysis table. They are applied, reviewed and undone with the plan, need no SQL migration and keep one plan per race. A separate table would not apply with proposals or be covered by undo.

Validation lives in the field schemas: stations in course order with distinct ids, `HH:MM` times, cutoffs up to six days after race day. Owner update patches carry no defaults, so an update that omits a field keeps it. Agents of the granted race write them through a narrower station schema without `verified` or `source`: the engine keeps the owner's values by station id, a new station starts unconfirmed, and an agent that renames or moves a confirmed station clears its confirmation.

The plan also holds the owner's effort and weather assumption: `effortPercent` and `weatherPercent`, each a percentage of the moving time in steps of 0.5, and a `weatherNote` of up to 300 characters. They live in the plan, not in a separate record, so every view of the race and the race card use the same assumption. The assistant neither sees nor writes it: the planning context leaves the three fields out of `racePlans`, so no digest depends on them, and the agent forms have no such fields, so an agent update keeps the owner's values.

Arrivals, margins, legs and moving time are computed when shown, from the course estimate and the plan, and never stored. Times are wall-clock times in the profile timezone, counted from race-day midnight.

## Consequences

- Expected benefit: changing a station or the start time updates every view of the plan at once, with no stored result to fall out of date.
- Compatibility cost: older parsers reject a plan holding these fields; a planning context limited to a race changes shape, so a context read before the upgrade is stale. Matched application/CLI upgrades and backup-based rollback are documented in [race day upgrade](../development.md#race-day-upgrade).
- The race permission covers these fields for the agent of that race, as for the briefing, and extends to the nutrition profile, and to the race's fueling rehearsals only when the grant was approved with `includeRehearsals`, which the approval screen sets for every race grant and says so. A race grant approved earlier has no such flag and does not receive rehearsals until it is approved again.
- A race grant can also carry `includeRaceLessons`, set by an unchecked box on the approval screen, which adds the lessons of the 10 most recent other races that have a review with lessons, with those races' titles and dates; a grant approved earlier has no such flag and reads none until it is approved again.
- A race in another timezone and a clock change during the race are not handled.
- Reconsider when stations must be shared between races or imported from a course file.

## Relationships

- [ADR 050](050-full-coaching-defaults.md) supersedes the unchecked lessons default for Full coaching.

- Extends [race plan as a Training record](023-race-plan-record.md).
- Requirements and acceptance: [race preparation](../features/race-preparation.md).
