# 036: One agent connection for up to five races

## Record

Status: accepted
Recorded on: 2026-12-10
Status basis: the maintainer's answers of 2026-12-10 on [issue #267](https://github.com/bidulelabs/athlete-panel/issues/267) approved the `raceIds` contract, the migration of stored grants and proposals, the check at approval and the single list of lessons.

## Context

[ADR 023](023-race-plan-record.md) gave a planning scope one optional `raceId`. An owner who prepares several races in a season (priorities `A`, `B` and `C`) had to approve one connection per race, and an agent could not read the plans, rehearsals and courses of the races side by side.

Stored grants, waiting proposals and pending approvals hold the scope in strict schemas that the workspace lists, proposal review and the connection receipt parse on every read, so a stored `raceId` that the new schema does not know breaks those pages.

## Decision and rationale

`raceIds`, one to five different race ids, replaces `raceId` in the planning scope. `racePlans`, `rehearsals` and `raceLessons` keep their names and hold the rows of every granted race; `raceCourse` becomes `raceCourses`, one entry per granted race by race date. `racePlan.create` must name a granted race, and the course of each race plan command is checked against the race of that command. Lessons stay one list for the connection: the 10 most recent reviewed races that are not granted.

Approval refuses an id that is not a race event from today to one year ahead, so the limit of five and the one-year rule are server rules and not only form rules.

Migration `004-race-ids.sql` rewrites `raceId` as `raceIds: [raceId]` in `host.grants.scope`, `host.proposals.context` and `agent_bridge.connections.approval`, only in rows that have `raceId` and no `raceIds`. A migrated grant has the same plans, rehearsals and lessons, so its context digest does not change and a proposal waiting before the upgrade stays valid. The code reads only the new shape.

Evidence: [multi-race context tests](../../tests/unit/multi-race-context.test.ts) pin the context digest of a one-race connection to the value the previous release computed, and [race ids tests](../../tests/integration/agent-race-ids.test.ts) run the migration on stored shapes and review and apply a proposal that waited through it.

## Consequences

- Benefits: one connection prepares a whole season; no code for the old shape.
- Costs and risks: one more migration, which the maintainer coordinates; an agent that read `raceId` or `raceCourse` must read `raceIds` and `raceCourses` (the skills do); an earlier release rejects a scope holding `raceIds`, so a rollback needs the matching pre-upgrade backup.
- Reconsider when: a season needs more than five races in one connection.

## Alternatives

- Revoke grants that hold a `raceId` and have the owner connect again: rejected because it drops waiting proposals.
- Accept `raceId` forever beside `raceIds`: rejected because every reader of the scope would carry both shapes.
- Ten lessons per granted race: rejected because the context would grow with the number of races.

## Relationships

- [ADR 044](044-open-agent-dates.md) supersedes the one-year race cutoff for new general approvals.

- Extends: [ADR 023: Race plan as a Training record](023-race-plan-record.md).
- Related requirements: [Agent training](../features/agent-training.md) and [Race preparation](../features/race-preparation.md).
