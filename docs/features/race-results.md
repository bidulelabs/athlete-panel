# Race results

## Purpose and scope

Record a finish, a partial attempt or a missed start on a road or trail race without needing a course, training plan or recording. [Issue #451](https://github.com/bidulelabs/athlete-panel/issues/451) also requests supervised result drafts from assistants. Organizer lookups and live timing are outside this feature.

## Intended behavior

**Record result** opens one form from the selected race, Calendar race details or [Race history](race-history.md). Eligibility starts on race day in the profile timezone. An existing result opens for editing. A separate detailed review can still be started with just a watch or plan. Cancelling the form creates nothing.

- Choose Finished and enter official elapsed time as H:MM:SS. Hours may exceed 24. A blank time stays unknown. Overall and category places and their respective field sizes are optional positive integers. A tie can use the published place. Each place must fit its own field. An optional HTTP or HTTPS link points to the organizer's results.
- An unknown outcome, did not start, did not finish, stopped at a station and missed cutoff remain distinct. A station is required only for a station stop. Partial distance can be entered for the three DNF outcomes. A non-finish has no official time, rank or finish clock. DNS has no actual start, arrivals, stops or consumption.
- Watch start, duration, distance, ascent, heart rate and pace stay separate. **Use the watch times** copies clocks only. The signed difference is watch duration minus official seconds. Recorded pace uses the same recording's duration and distance. Moving estimates cannot supply official time. Owner clocks use the review timezone and explicit day offset. Ambiguous local times leave elapsed time unknown.
- The scales for perceived effort and satisfaction run from 0 to 10. Empty values stay unknown. Optional explanations and repeat/change lessons remain available alongside the detailed checkpoint and nutrition sections. A review holds up to 20 lessons. With one slot left, choose either Repeat or Change. Trying to add both keeps the draft open. Clear a value by emptying it. Validation and request errors keep the draft open.
- One [review](race-preparation.md#post-race-review) per race holds all of this. The first save checks the plan and course revisions and captures the plan once. A race without a plan has no comparison. The review labels capture timing against the start. Only an eligible earlier snapshot supplies an agent forecast. Later edits to the plan leave it intact. Before the first save, reloading after a terrain or reference change refreshes the estimate, station arrivals and planned servings together. A compatible draft keeps the entered values. If the plan or products no longer match, reopen the result form before saving.

A suggested lesson may include [interval evidence](race-recording-data.md#interval-calculations). Its time or distance bounds, analysis version, recording revision and opaque key are saved with the accepted lesson. The proposal links to Analysis when that plugin is enabled. Otherwise the interval and revision remain visible as text. A changed recording invalidates the link and blocks pending proposals based on it. The original observation stays with the review until the owner edits or removes it.

When only lessons change, the proposal shows the review it will create or update and asks the owner to approve the suggested lessons. The official result stays unchanged. A first review still captures the current plan if present. A proposal that also changes or clears any official field shows the full result confirmation.

## Acceptance scenarios

| Scenario | Expected behavior | Evidence |
| --- | --- | --- |
| No plan, rejected save, retry, reload and watch copy | 1:42:08 stays official. A 1:44:12 watch duration is 2:04 longer. A zero rating remains zero. | [Browser tests](../../tests/e2e/race-review.spec.ts) |
| 26:03:07, invalid place, DNS with clocks, DNF without station | Preserve seconds across reload. Reject inconsistent fields. Retain partial distance. | [Training tests](../../tests/integration/race-reviews.test.ts) |
| Terrain changes in another tab before the first save | Reload, retain the official time and stop duration, then freeze the refreshed estimate and arrivals. | [Browser retry](../../tests/e2e/race-review.spec.ts), [draft compatibility](../../tests/unit/race-review-form.test.ts) |
| The linked manual completion changes | Reject stale result submissions and applications for agents who could see the completion. Leave restricted reads unchanged. | [Grant checks](../../tests/integration/race-history.test.ts) |
| A later recording, legacy review or missing activity | Respect recording priority, source permissions and unknown values | [History tests](../../tests/unit/race-history.test.ts) |
| Grant without result access, pending proposal, changed review, rejection, expiry and undo | No extra disclosure or write. Revalidate exact changes and preserve hidden fields. | [Agent integration](../../tests/integration/race-history.test.ts), [owner approval](../../tests/e2e/race-history.spec.ts) |
| A suggestion with interval evidence and no official facts | Review shows only new lessons and links to the exact section. Approval leaves an unknown finish unknown. | [Proposal diff](../../tests/unit/proposal-race-result.test.ts), [lesson approval](../../tests/e2e/race-interval-coaching.spec.ts) |

## Observed implementation

Training validates the [merged record](../../plugins/training/race-result.ts) and owns revision checks, deletion and undo. Optional fields preserve old JSON. [Race analysis](../../plugins/race-analysis/race-review-dialog.tsx) opens the form, submits a single creation or patch and [compares times](../../plugins/race-analysis/race-review-comparison.ts). History and [Your year](year-recap.md) show official time first when available. The normalized recording currently exposes duration. No separate moving time is inferred.

## Contracts and constraints

[Result contracts](../../packages/contracts/src/race-results.ts) store elapsed seconds and partial metres. The [proposal service](../../plugins/race-analysis/agent-results.ts) accepts a single field patch under the [result permissions](agent-training.md#race-result-proposals). New private Full coaching connections with Race analysis preselect all five history and result permissions for the current year through approval. Earlier grants keep their scope. The agent cannot submit a review command, change a snapshot or apply a proposal. See [decision 056](../decisions/056-race-results.md), [verification](../plans/race-results.md) and [upgrade steps](../development.md#race-results-upgrade).
