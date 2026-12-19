# 046: Let an assistant propose past efforts

## Record

Status: proposed
Recorded on: 2026-12-16
Status basis: design proposal on [issue #392](https://github.com/bidulelabs/athlete-panel/issues/392), awaiting the maintainer's answer.

## Context

The finish estimate of a race uses the owner's past efforts, which only the owner could add. An assistant that prepares a race can see the imported activities and knows which ones resemble the race, but had no way to propose them. Past efforts are not Training entities: they are references and stored files owned by Race analysis.

## Decision and rationale

Two commands, `raceEffort.create` and `raceEffort.delete`, handled like race scenarios: the server works out the review from the stored files, the review digest covers it, and applying is refused with `stale_context` when anything changed. The assistant names an imported activity and the server reads its route when the proposal is applied, with the same checks as the owner's **Effort source**, so no coordinates or files cross the agent boundary. A race must be in `raceIds` and an activity must fall inside the dates the connection can already read, its planning dates and, when it shares activities, its history, which keeps the reach of the connection unchanged and needs no new permission flag. A proposal with past efforts holds nothing else, because the estimate it changes is what a plan or a scenario is written from.

Past efforts are not Training changes, so the History entry has an actor without undo and the owner removes an effort on the Course tab.

## Consequences

The context gains `routeActivities` and reference ids. A context digest that covered the course summary changes once at the upgrade. Garmin routes were out of scope here because only imported Apple Health activities keep a route; [issue #435](https://github.com/bidulelabs/athlete-panel/issues/435) adds them by reading the track of one Garmin activity when an effort is proposed.

## Relationships

[Agent past efforts](../features/agent-training.md#past-efforts) · [Race course analysis](../features/race-analysis.md) · [Race scenario drafts](038-race-scenario-drafts.md)
