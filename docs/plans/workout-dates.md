# Workout dates · Phase 1

The owner approved the [issue 557 design](https://github.com/bidulelabs/athlete-panel/issues/557) and requested implementation on 27 December 2026. Work started at `ed8f6be1`. The [decision](../decisions/557-workout-dates.md) records the date policy. [Reviewed agent training](../features/agent-training.md#workout-dates) owns the protocol.

## Athlete decision and acceptance

Before choosing the next recovery day, record what happened on the previous run. A single private Full coaching approval can read last week, new permitted imports and planned workouts. A selected race must leave workout dates unchanged. Log the past run, edit today's workout and move a later session in one ordinary proposal. Verify the three revisions, one owner Apply, retry and Undo. Repeat with an exclusion, an expired or revoked grant and a changed workout. No partial updates are allowed.

## Integration points

Use `effectiveGrant(tx, saved)` for the current permitted history. Use `workoutProposalDates(planning)` for inclusive workout bounds and `describeAgentDates(grant, today, format)` for display. Missing `planning.workoutDates` preserves the old projection. The new grant field is independent of future correction or recording-match permissions. Those operations still require their own explicit capabilities, current evidence and domain validation. The owner-only `workout-dates` operation changes this selection on eligible active grants. The shared dialog and connection duration are separate work.

## Local verification

The [permission suite](../../tests/unit/coaching-access.test.ts) covers presets and opt-outs. The [database cases](../../tests/integration/agent-workout-dates.test.ts) exercise the batch, expiry, stale revisions, a 1,600-row archive and local midnight through the Paris autumn clock change. The [CLI browser flow](../../tests/e2e/agent-connect.spec.ts) changes and resets date choices, approves the connection and reads a specific window.

The [approval](../images/557-workout-dates/ui-review.json), [receipt](../images/557-receipt/ui-review.json) and [list](../images/557-connected-agent/ui-review.json) recipes use an isolated synthetic instance. Before capture, create two synthetic general connection requests named Training notebook. Leave one pending and approve the other for 30 days using that build's private Full coaching preset. In disposable browser storage only, assign their request IDs to the recipe fixtures ending in 001 and 002 respectively. Capture during the pairing window without a code or token in the URL. Keep images local.
