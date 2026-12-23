# 031: Keep a frozen copy of the plan in the post-race review

## Record

Status: accepted. Recorded on: 2026-11-29.

Status basis: accepted and shipped in [v0.8.0](../changelog.md#v080-2026-12-04) (2026-12-04), implementing [issue #124](https://github.com/bidulelabs/athlete-panel/issues/124).

## Context

The post-race review compares what happened with what the plan said. The plan changes until race day and after it, and [decision 023](023-race-plan-record.md) keeps no list of past versions, so the plan of the day the review starts cannot be read back later.

## Decision and rationale

Store the review as a Training record of kind `raceReview`, one per race, with no SQL migration. It holds a copy of the plan taken when the review starts (`planned`) and never changes it. Keeping versions of the plan was rejected: decision 023 stays true. Storing only a reference to the plan was rejected: a later edit would rewrite the comparison.

The engine checks the copy against the saved plan when the review is created: the revision, the course, the start time, the cutoffs, the aid stations, the effort and the weather. The expected times, the estimate and the fueling lines come from the client, which has the course and the products; the engine checks only their bounds. A preview opened in another tab and now out of date is refused. The course lives in Race analysis, which Training cannot read, so the Review tab starts the review through a Race analysis operation that checks the course analysis revision and applies the command in the same transaction: a course replaced after the page loaded starts nothing.

The review keeps the race date and the profile timezone it was created with, so moving the race or changing the profile does not move or reject the times. An assistant never reads or writes a review: it is in no planning context and no agent command.

## Consequences

- Expected benefit: the comparison stays true whatever happens to the plan afterwards.
- Compatibility cost: older parsers cannot read a change history holding a review; matched application/CLI upgrades and backup-based rollback are documented.
- The expected times are as trustworthy as the client that computed them.
- Reconsider when several versions of a plan, or a review without a race, are requested.

## Relationships

[Decision 056](056-race-results.md) proposes scoped result reads and drafts while preserving this snapshot rule.

- Keeps [decision 023](023-race-plan-record.md) as it is and builds on [decision 024](024-race-day-in-race-plan.md).
- Requirements and acceptance: [race preparation](../features/race-preparation.md#post-race-review).
