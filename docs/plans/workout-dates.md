# Workout dates · Access and evidence

The owner approved the [issue 557 design](https://github.com/bidulelabs/athlete-panel/issues/557) and requested implementation on 27 December 2026. Work started at `ed8f6be1`. The [decision](../decisions/557-workout-dates.md) records the date policy. [Reviewed agent training](../features/agent-training.md#workout-dates) owns the protocol.

## Athlete decision and acceptance

Before choosing the next recovery day, record what happened on the previous run. A single private Full coaching approval can read last week, new permitted imports and planned workouts. A selected race must leave workout dates unchanged. Log the past run, edit today's workout and move a later session in one ordinary proposal. Verify the three revisions, one owner Apply, retry and Undo. Repeat with an exclusion, an expired or revoked grant and a changed workout. No partial updates are allowed.

## Integration points

Use `effectiveGrant(tx, saved)` for the current permitted history. Use `workoutProposalDates(planning)` for inclusive workout bounds and `describeAgentDates(grant, today, format)` for display. Missing `planning.workoutDates` preserves the old projection. The new grant field is independent of future correction or recording-match permissions. Those operations still require their own explicit capabilities, current evidence and domain validation. The owner-only `workout-dates` operation changes this selection on eligible active grants. The shared dialog and connection duration are separate work.

| Consumer | Integration point |
| --- | --- |
| Correction and matching | Add each optional capability to the [contracts](../../packages/contracts/src/domain.ts) with its own [preset](../../packages/contracts/src/coaching-access.ts), opt-out, receipt and tests. Require the exact capability at read, submission and Apply. Preserve its absence on saved grants. |
| Correction | Use the [planning window](../../plugins/agent-bridge/workout-dates.ts) from the saved `contextDigest`. Check the scheduled and performed days and any destination with the existing [source and date checks](../../plugins/agent-bridge/proposal-validation.ts). Bind the starting workout revision once across related operations. |
| Recording match | Use [scopedGrantRead](../../plugins/agent-bridge/race-access.ts) and `readableActivityDates(access)` before candidate selection. Require activity history and the new operation permission. Revalidate the chosen recording ID, revision and local day against the effective grant and reviewed window. |
| Renewal and review | Reuse [WorkoutCoverage and WorkoutDateFields](../../plugins/agent-bridge/workout-coverage.tsx). Preserve the saved permission including null endpoints, explicit exclusions and absent fields. Keep expiry separate from the seven-day proposal deadline and the date window. |

Coordinate the [composition update](../development.md#workout-date-upgrade) before integrating the branches. This branch uses contracts 2.86.0, Agent Bridge 2.67.0 and Training 2.62.0. Training adds an optional argument to `calendarTrainingSelection` for dependencies of the selected plans and races. Resolve shared version pins, generated contracts, the registry and skill adapters together with `pnpm generate`. No new migration is needed for this change.

## Local verification

The [permission suite](../../tests/unit/coaching-access.test.ts) covers presets and opt-outs. The [database cases](../../tests/integration/agent-workout-dates.test.ts) exercise the batch, expiry, stale revisions, a 1,600-row archive and local midnight through the Paris autumn clock change. The [CLI browser flow](../../tests/e2e/agent-connect.spec.ts) changes and resets date choices, approves the connection and reads a specific window.

The [approval](../images/557-workout-dates/ui-review.json), [receipt](../images/557-receipt/ui-review.json) and [list](../images/557-connected-agent/ui-review.json) recipes use an isolated synthetic instance. Before capture, create two synthetic general connection requests named Training notebook. Leave one pending and approve the other for 30 days using that build's private Full coaching preset. In disposable browser storage only, assign their request IDs to the recipe fixtures ending in 001 and 002 respectively. Capture during the pairing window without a code or token in the URL. Keep images local.

### Results on 27 December 2026

The final local build at `e7e836c2` passed `pnpm check` with 3,099 unit tests, `pnpm test:integration` with 1,364 tests across 71 files, and `pnpm build`. Lint reported 803 warnings and no errors. The isolated web and database services used loopback ports 36557 and 56557 in the dedicated test environment.

- All 44 selected desktop and phone browser cases passed, including one-day logs, restricted permissions, race plans, a 1,500-change legacy proposal and the CLI date window. The date editor also passed three repeated runs per device.
- Keyboard checks in both themes on each device covered including the preceding day, invalid dates, Save visibility and focus after Cancel. A separate synthetic run in all four combinations used a selected race and one grant for a past log, today's title and a shorter future run. Reject left all three unchanged. Apply saved all three in one batch. Undo restored the originals.
- The three recipes produced 12 baseline and 28 updated captures. Local visual review and `pnpm ui:check ed8f6be1 HEAD` passed. No attachment was published. The 30-day choice in the receipt fixture was explicit. The general default, renewal and common review dialog remain with issue 560. No recorded-sport or recording-match permission was enabled.

## Phase 2 · Effective access

The owner approved this phase on the combined candidate `2236dc60`. Before changing last week's partial run, an assistant needs to compare 40 manual minutes with two plausible recordings. The same connection must work across local midnight. A change to the recording the owner reviewed must stop the batch. See [the synthetic examples](../../tests/integration/agent-workout-evidence.test.ts) and [the rehearsal limits](../../tests/integration/fueling.test.ts).

### Integration with corrections and matches

1. Use [scopedGrantRead](../../plugins/agent-bridge/race-access.ts) for a separate read. It checks active access, saved approval and the local day projection again outside the data snapshot. Run [requireWorkoutHistory](../../plugins/agent-bridge/workout-evidence.ts) with the effective grant before selecting candidates and as the delivery check. Use `'garmin'` for new choices, `'linked'` for retained recordings and omit the third argument for manual evidence. Check each operation's own explicit permission too.
2. Resolve a bounded window, load [planningWorkspace](../../plugins/agent-bridge/workout-dates.ts) and project it with `windowScope` and [boundedContext](../../plugins/agent-bridge/proposal-validation.ts) using the same effective history. Use the projected rows for comparison. Internal dependencies may include unshared workouts or recordings. Obtain occupancy separately without disclosing other workouts. Use Training's validator with the final sport.
3. At submission and again in [review and Apply](../../plugins/agent-bridge/proposal-review.ts), pass `assertWorkoutEvidence(tx, access, snapshot, current, targets)` the saved and current server projections with their window and saved grant digest. The target takes `workoutId` and the initial `expectedRevision`. For a selected recording add `activityId` and `activityRevision` together. The existing linked log path uses this check. Correction and linking on one workout share that starting revision. Their separate permissions, logical action count, selection digest and owner confirmation remain with the operation implementations.

No new grant field, agent command, renewal behavior or layout ships in this work. The existing [date decision](../decisions/557-workout-dates.md) and transaction ownership still apply. The coordinator will integrate and verify the combined correction and link separately.

### Phase 2 verification on 27 December 2026

The [implementation](../../plugins/agent-bridge/workout-evidence.ts) at `9956ab87` passed the production build and `pnpm check` with 3,131 unit tests. Lint reported 816 warnings and no errors. The final focused run passed 93 database cases across workout dates, evidence, historical access, file links, fueling and recorded sport. An initial run with two workers on one disposable database caused fixture resets to overlap. All subsequent database runs used one worker per isolated database.

The 50 selected desktop and phone browser cases passed. After preserving account separation in weekly health totals, the rebuilt application passed 12 repeat cases and a separate review of past, current and future workouts with a selected race in both themes on each device. Reject left the workouts unchanged. One Apply committed all three changes and Undo restored them. The primary button remained visible. The [Training plans recipe](../images/557-training-plans/ui-review.json) covers the consumer of the shared date helpers. The review uses separate synthetic databases on the base and proposed builds. Images stay local.
