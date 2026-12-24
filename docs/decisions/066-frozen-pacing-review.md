# ADR 066: Freeze the pacing plan a race review is read against

## Record

Status: proposed.
Recorded on: 2026-12-23.
Status basis: recorded in answer to the owner's review of [PR 471](https://github.com/bidulelabs/athlete-panel/pull/471), which reproduced the defect below in a combined preview and asked that the evidence be captured with the race review snapshot. Implemented in the same change. Acceptance needs the owner's agreement on where the snapshot lives and a check of the Review tab in a browser, which has not been done.

## Context

A race review freezes the race plan it compares against. `review.planned` carries the plan revision, the course it was written for, the start time, the cutoffs, the stations and their arrivals, taken at the moment the review is started, and the training engine refuses a review whose frozen plan no longer matches the saved one. That is what lets the station-by-station comparison stand as a record: editing the plan afterwards cannot rewrite what the review says was planned.

The power axis of the review — the pacing plan's section targets against the power actually held — had no such freeze. It read the pacing plan saved **now**. The owner reproduced what follows from that: with one unchanged recording, changing the objective from *Recommended* to *Fastest sustainable* after starting the review moved the planned average from 158 W to 176 W and turned a section ridden at 204 W from *Over plan by 6 W* into *As planned*. Restoring the objective restored the verdict. A review that rewrites its own verdicts when a setting changes is not a record of anything.

Replacing the course or reading the forecast again does the same, by a different route: both change the section targets the comparison is read against, and the forecast behind those targets is itself a reading taken at a moment.

The pacing plan is not in the review record. `review.planned` lives in Training's workspace state; the pacing plan, its course, its sections and its forecast live in Race analysis. Putting cycling section targets into the training workspace would put a cycling pacing rule in the training engine, which has to validate what it holds, and the repository keeps training rules out of shared services and feature rules in their plugin.

## Decision and rationale

Freeze the whole pacing plan in Race analysis, **in the transaction that creates the review**, keyed to the race, and compare against that.

- `race_analysis.review_pacing` holds one row per race: the review it was frozen for, when it was frozen, the course revision and length, the whole `CyclingPacingPlan` as JSON, and the identity of the forecast those targets were solved with (provider, read time, how many sections it covered, and whether it was read before the start).
- The row is written by `startReview`, the operation that creates the review, inside its idempotent transaction. There is one freeze at one moment, not a second freeze that can drift from the first.
- Every review start rewrites the row, or deletes it when the race has no plan to freeze. The row therefore always belongs to the review in force; its authority does not rest on the review id it carries, which the client may not have named.
- The whole plan is stored, not a summary. What is compared and what was frozen are then the same object, and a later change to the comparison cannot find a field the freeze did not keep.
- `power-review` compares against the frozen plan by default and says so on screen, with the date of the freeze. `against: 'current'` asks the same question of the plan saved now; the screen labels that a what-if and never the record.
- The screen states two things the freeze does not fix: that the plan saved now **differs** from the frozen one, when it does, and that the review was started more than two days after the race, in which case the plan it froze may already have been edited by then.
- A review started before this existed has no row. It compares against the plan saved now, says it froze no plan, and is not offered the what-if, there being nothing to contrast.

Storing the frozen plan beside the pacing plan, rather than in the review record, keeps the cycling rules in the plugin that owns them while still giving one freeze at one moment. The cost is that two records describe one review, which the next paragraph takes seriously.

## Consequences

- Benefits: the power axis of the review is a record. Editing the setup, the objective, the course or the forecast after the review has started cannot change what it says was planned, and the screen says which plan it holds and when it was taken. Reading the forecast again for a future race no longer rewrites a past review's verdicts.
- Costs and risks: one review is now described by two rows in two schemas, and nothing in the database ties them. Deleting a review leaves the frozen plan behind; it is ignored, because the comparison needs a review with a linked recording, and starting a review again overwrites it. A race whose review is deleted and never restarted keeps a row until the race is deleted. The whole plan as JSON is larger than a summary, which on a single-athlete instance is a row of a few kilobytes per race. The freeze happens at review start, so a plan edited between the race and the review start is frozen as edited, which the screen says rather than hides.
- Reconsider when: the review record itself moves, or a change touches `review.planned`. Then the two rows should become one, with the pacing evidence carried in the review snapshot and the training engine given a contract it can validate without holding a cycling rule. Reconsider also if a second review per race is ever allowed, which the one-row-per-race key forbids.

## Alternatives

1. Freeze the whole plan in Race analysis, written in the review's own transaction (selected above).
2. Carry the pacing evidence inside `review.planned`, in Training's workspace. One record, one revision, validated by the engine that already refuses a mismatched frozen plan — the shape the owner asked for. Rejected for now: `domain.ts` cannot import the pacing contracts without a module cycle, and the training engine would hold a cycling pacing rule. It is the right destination, and the Consequences name when to move.
3. Freeze a summary — the section targets, the model and the forecast's identity — rather than the plan. Smaller, and enough for today's comparison. Rejected: the next figure the comparison wants would not be there, and a summary invites a drift between what was frozen and what is compared.
4. Recompute from the saved settings as they were, by keeping a revision and replaying the solve. No stored plan, but it needs every input to be versioned — the recorded power the model is fitted to above all, which moves with every ride imported. Rejected: it would not reproduce the plan.
5. Leave it as it was and say on screen that the plan is the one saved now. What the change being reviewed did. Rejected by the owner's reproduction: the sentence does not stop the verdicts from moving.

## Relationships

- Related requirements: [Cycling race pacing](../features/cycling-race-pacing.md), [ADR 063](063-cycling-pacing-model.md) for the model the replay shares with the plan, [ADR 065](065-race-weather-forecast.md) for the forecast whose identity is frozen with the targets.
- Related decisions: the race review's own freeze of the race plan, in [Races and race workflows](../plans/races-workflows.md) and the training engine's `assertPlannedMatchesSavedPlan`.
