# Optional workout and race feedback

## Purpose and scope

After a demanding effort, record what limited you so your next training decision can account for your experience alongside measured facts. [Issue #532 and the approved examples](https://github.com/bidulelabs/athlete-panel/issues/532) cover existing workout completion, Race Review and Agent Workspace. A provider and a weather service are unnecessary. This feature supplies no diagnosis or automatic change to training.

## Intended behavior

Keep ordinary saves short. **More feedback** reveals **What limited you?** on an easy workout. Difficult or partial workouts and race results surface the question directly. Choose several factors, **None** or **Unknown**. Skip the question or use **Skip** to remove an answer. The private explanation is independent. A skipped workout retains its completion reason and notes but has no performance report. A temporary switch back restores unsaved answers.

A confirmed answer on the same record opens selected. A linked report appears as a reference without its explanation. Turning off Race analysis hides these references in workout completion. A stored race alone cannot expand the feedback controls. An explicit link or unlink overrides the review’s older recording. A link needs the same performed date and recording identity or a direct manual workout association. Avoid guesses when evidence is ambiguous. A local answer takes precedence, with any different linked answer kept separate. Correct the original record to change its answer. Cancelling leaves it intact. On failure retain the draft, compare competing edits and refresh stale evidence before saving again.

## Acceptance scenarios

| Decision | Expected result | Verification |
| --- | --- | --- |
| Log an easy workout or switch to Skipped | Existing save path, no mandatory answer or invented zero | [Completion browser tests](../../tests/e2e/completion-details.spec.ts) |
| Record a hard session, reload after a concurrent edit | Legs and Heat appear in the retained draft, the owner chooses the correction | [Keyboard and conflict tests](../../tests/e2e/completion-details.spec.ts) |
| Correct a linked answer or change the recording | Measurements survive, stale references disappear and private text stays at its source | [Domain tests](../../tests/unit/reported-feedback.test.ts) |
| Record a manual finish without a watch and retry a failed save | Retain a zero rating, Legs and Fueling | [Race browser tests](../../tests/e2e/race-review.spec.ts) |
| Review repeated reports or a missing answer | Count only permitted reports and show missing coverage | [Workout access](../../tests/integration/coaching.test.ts), [race access and undo](../../tests/integration/race-history.test.ts) |
| Connect an assistant and review one feedback draft | Defaults reset and opt-outs work. Only the owner confirms the exact dated diff. Rejection, revocation and concurrent edits prevent application | [Approval](../../tests/e2e/agent-connect.spec.ts), [CLI and browser](../../tests/e2e/race-history.spec.ts), [race integration](../../tests/integration/race-history.test.ts) |

## Observed implementation

Training stores workout feedback on the completion and race answers on the existing review. Both use [one control](../../plugins/training/limitation-fields.tsx) and [one report service](../../plugins/training/reported-feedback.ts). Implementation choices for the initial reveal are Hard or Very hard, RPE at least 8 of 10, Limiting or Stopped discomfort, partial status or an existing answer or reference. Running highlights surface. Cycling includes equipment, as do swimming and strength. Previously saved choices remain visible after a sport change. The optional private field allows 300 characters.

[Race analysis](../../plugins/race-analysis/race-history.ts) filters races before deriving answers, totals, pagination and proposal evidence. [Simulation](../../plugins/race-analysis/agent-results.ts) uses the Training engine and existing first-review plan snapshot. [Agent Bridge](../../plugins/agent-bridge/proposal-review.ts) checks the authorized scope, digest and immutable diff at review and apply. The owner can reject or undo through the existing audit transaction. A later edit to that record blocks undo. See [decision 069](../decisions/069-reported-feedback.md).

## Contracts and constraints

For consumers including #536, #537, #539, #540 and #542, use [the public schemas](../../packages/contracts/src/reported-feedback.ts), [generated reference](../reference/contracts.json) and Training’s [public helpers](../../plugins/training/public/shared.ts). These are athlete reports. A report of heat does not establish a measured temperature or a physiological cause.

- `limiters` is absent or null for unanswered, `"none"`, `"unknown"` or a nonempty distinct subset of `legs`, `breathing`, `heat`, `fueling`, `equipment`, `surface`, `pacing` (intentional pacing). A private `limiterNote` never travels with a linked reference. Factor order has no meaning. Keep the saved order when only the order changed in a draft. Preserve an omitted field on a patch. Use null only to clear a reported field deliberately.
- For historical workouts require `training`, `includeFollowUp` and an in-scope performed date. Use the record ID, `data.feedback` and `data.reportedSource` (workout ID, performed date, revision and limiters). The original RPE is 1–10. A `feedback` summary row covers performed, non-skipped workouts in the requested period. A reviewed `workout.complete` needs the current planning digest and workout revision, eligible dates, `allowWorkoutLogs`, `allowFeedback` and planning `includeFollowUp`. Notes require the corresponding historical or planning `includeNotes`.
- For `race-history`, require `history.raceHistory.raceFeedback.read`, within both date windows and selected race IDs. Read the race ID and date on the row. Its `feedback` identifies the race review, revision, date, reported answers, perceived effort and satisfaction (0–10). Null identity and revision mean no review yet. The optional `linkedWorkout` reference requires shared activities, training and follow-up. Historical notes must be enabled for the race’s private explanation. Results and sensors alone expose no feedback or limitation counts.
- `totals.limitations` covers the filtered races and `seasonTotals.limitations` the authorized season before pagination. Exclude DNS and date conflicts. Count the race answer first, otherwise use its permitted reference. The same count shape applies to workout summaries. Report `eligible`, `missing`, `none`, `unknown` and counts per selected factor in `factors`. One response can contribute several factors. Omitted aggregates are withheld. Deduplicate by source, ID and revision when comparing these surfaces. Never sum their overlapping denominators.
- `raceFeedback.patch` needs the separate `raceFeedback.propose` flag. Supply one race ID and only the athlete’s reported fields in `values`. When a query uses `hideActivities` or `hideManual` to suppress authorized workout references, the server omits `proposals.feedback` and `feedback.contextDigest` across the page. Reread the race without those filters before preparing a proposal. Use the scoped `feedback.contextDigest` and [CLI guidance](../ai-agents.md#share-workout-and-race-feedback). Verify the target and field diff with preflight. Evidence binds the connection, history, event, review, link, visible linked answer and initial plan and course revisions. The owner confirms with `confirmedRaceFeedback` and the reviewed digest. Results, recordings, lessons and injury reports are outside the allowlist. Ambiguous targets require clarification. Refresh after any stale read.
- [Full coaching defaults](adaptive-coaching.md#intended-behavior) apply only to new private connections with Race analysis and eligible history. Preserve explicit opt-outs, earlier grants and narrower profiles. Follow the [upgrade procedure](../development.md#reported-feedback-upgrade).

See the [verification record](../plans/reported-feedback.md) for what was exercised locally.
