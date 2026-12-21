# 038: Race scenario drafts from an assistant

## Record

Status: proposed
Recorded on: 2026-12-10
Status basis: design proposal on [issue #155](https://github.com/bidulelabs/athlete-panel/issues/155#issuecomment-7588708524), awaiting the maintainer's answer.

## Context

An owner compares alternatives to a race plan in the Scenarios tab: effort, weather and the stop at each aid station, with the finish and cutoff margins worked out by Athlete Panel. An assistant that prepares a race could draft those alternatives, but an assistant has no race scenario command, reads no scenario and sees no effort or weather of the plan.

A scenario is stored with what it was made from (`basedOn`: the course, its estimate, the plan's stations, effort and weather), which the browser writes. A stored proposal is parsed again at every review, and a scenario applied by the owner must read like one the owner saved.

## Decision and rationale

One scope flag, `allowRaceScenarios`, unchecked by default and refused without a race, shares the effort, weather and note of the plan and the saved scenarios, and permits `raceScenario.create`. Writing without reading cannot compare to the plan, so one box covers both, as nutrition changes did for `allowNutritionChanges`.

`raceScenario.create` carries inputs only: the course id read, a name, effort, weather, a weather note, an optional weather source and the stops that differ. No finish time, no `basedOn`. The server stores the same record an owner would: it adds the plan's stop for every station left out and writes `basedOn` from the saved plan and the estimate it reads in the same transaction. The stored command therefore has a second schema (the assistant's schema stays strict and shows no `basedOn`).

The course id is checked against the race's course at submission, as for race plans. The estimate is checked too, through the digest: with the flag, the context the assistant read is digested with the course summary of each granted race, as the assistant sees it, so a terrain, reference or course change between the read and the submission refuses it with `stale_context` and the assistant reads again. `basedOn` takes the estimate read in the submission transaction, which that check makes the estimate the assistant saw. Nothing is checked again at apply: a draft saved after the course or its estimate changed keeps what it was written for and reads as outdated in the Scenarios tab, as a race plan written for a replaced course is left to review ([race plan integration](../../tests/integration/agent-race-plans.test.ts) holds both cases).

A proposal that drafts scenarios for a race cannot create or change that race's plan, because `basedOn` must describe a plan the owner has seen. At most three drafts per race in one proposal, on top of the engine's four per race, so the owner keeps a slot and the review stays readable. An assistant never edits or deletes a scenario.

The owner sees each draft next to the plan in the review, and the numbers come from Athlete Panel: the review and the assistant's preflight answer carry an outcome per draft worked out on the server with the code of the Scenarios tab, from the course and the plan as they are at that moment. A draft that was written for an earlier plan or course is shown as outdated, with the reasons, and can still be applied. The digest the owner acknowledges covers the outcomes, so a course estimate that changes between the review and the apply asks for a new review, and an apply of a proposal that holds a draft without that digest is refused, as one that needs review is. Without Race analysis the outcomes cannot be worked out, so a draft is refused and a waiting one cannot be applied until the plugin is on.

`weatherSource` is `{ name, readAt }` with no link: a record of where the assistant took its weather, shown as stated by the assistant and not checked. A reading more than five minutes in the future is refused. When the owner later changes the weather percentage or the weather note of the scenario, the source is removed, so an adjusted weather does not read as an untouched forecast.

Evidence: [race scenario draft tests](../../tests/unit/race-scenario-draft.test.ts) pin the schemas and the stored form, and the draft tests in [race plan integration](../../tests/integration/agent-race-plans.test.ts) run each refusal, the apply and the undo on a real database.

## Consequences

- Benefits: an assistant can offer alternatives the owner reviews as scenarios, with no new record type and no draft status in the list of scenarios.
- Costs and risks: a second stored-command schema; an assistant that is granted the flag reads the effort and weather of the plan; a connection approved with the flag before this release can propose drafts after the upgrade, since one box covers reading and proposing; an earlier release rejects a stored proposal or scenario that holds the new fields, so a rollback needs the matching pre-upgrade backup.
- Reconsider when: assistants need to propose edits or deletions of saved scenarios, or a draft should be stored apart from saved scenarios.

## Alternatives

- Reuse `racePlan.update`: rejected because writing the plan's own effort would change the plan and every outcome with it.
- A scenario with a draft status stored before review: rejected because it would touch the list, the limit of four, the delete confirmation and the Outdated notice.
- Let the assistant send the finish time: rejected because the numbers shown to the owner must come from Athlete Panel.

## Relationships

- [ADR 050](050-full-coaching-defaults.md) supersedes the unchecked scenarios default for Full coaching.

- Extends: [ADR 023: Race plan as a Training record](023-race-plan-record.md) and [ADR 036: One agent connection for up to five races](036-races-of-one-connection.md).
- Related requirements: [Agent training](../features/agent-training.md#race-scenarios) and [Race preparation](../features/race-preparation.md).
