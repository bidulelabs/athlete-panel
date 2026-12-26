# Repeatable workout benchmarks

## Purpose and scope

Decide whether a familiar test improved enough to change training or whether to repeat it under comparable conditions. Mark the test where you prepare a workout, select a performed exercise or inspect a recording. Review it in the same details view. No new destination or mandatory log field is needed.

## Intended behavior

[Issue #534 and the approved desktop and phone examples](https://github.com/bidulelabs/athlete-panel/issues/534) establish the behavior and interaction. **Track as benchmark** is optional. A marked session shows the latest eligible result, the previous one, signed change, source links and expandable history. Keep short, skipped, partial, missing and incompatible results out of the comparison. Count a linked recording once. Ask the owner about ambiguous matches. A corrected measurement or undo changes the next read. Earlier versions stay separate. **Repeat benchmark** schedules a new test from details.

Keep measured values separate from estimates and profile values. No benchmark action sets FTP. Agent Workspace can read and propose only what the owner explicitly shares. Every write needs the applicable permission and an owner decision.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Ordinary workout, then marked test | Normal save remains available. Mark, review and schedule by keyboard | [Browser workflow](../../tests/e2e/benchmarks.spec.ts) |
| 200 W, 18:32 at 218 W, 210 W with a 20-minute protocol | +10 W and +5%. The short effort explains the 01:28 gap. Profile unchanged | [Database scenarios](../../tests/integration/benchmarks.test.ts) |
| Shared recording, different version or zero baseline | Count once, keep prior versions separate and omit a percentage over zero | [Domain comparisons](../../tests/unit/benchmarks.test.ts) |
| Repeated climb, reps or timed hold | Use confirmed distance and elapsed time or the actual first set at matching load. After correction or undo the same sources give the same owner and agent result | [Protocol coverage](../../tests/integration/benchmarks.test.ts) |
| Hidden baseline, missing rights, expired grant or changed source | No indirect delta, unapproved change or stale attachment. Owner can reject. A conflicting later edit blocks undo | [Access and review](../../tests/integration/benchmarks.test.ts) |
| Customized permissions and profile reset | New eligible Full coaching connections include the five choices. Existing grants and narrower profiles keep their scope | [Presets](../../tests/unit/coaching-access.test.ts) and [approval](../../tests/e2e/agent-connect.spec.ts) |

## Observed implementation

Training stores revisioned benchmark records and references in its existing store. The [command handler](../../plugins/training/engine/handlers/benchmark.ts) owns edits. [Reading attempts](../../plugins/training/benchmark-read.ts) resolves the current workout completion, performed sets and recording. [Activity Records](../../plugins/activity-records/benchmark-efforts.ts) supplies whole recordings and contiguous device laps. The [comparison](../../plugins/training/benchmark-results.ts) uses the same signed change as [race comparisons](race-comparisons.md). No estimate is generated.

The following implementation choices are open to review.

- Elapsed protocols require an explicit elapsed clock including pauses. A timer-only workout, an active-time Trainer recording or an older import without elapsed evidence stays excluded. Never infer elapsed time from sample count. A paused climb of 600 timer seconds and 660 elapsed seconds takes 30 seconds longer than a 630-second effort.
- A power test uses average watts over the exact elapsed duration. Derive a mean only from positive readings on an aligned one-second grid covering the recording. A stored zero could represent a dropout. Chart gap filling and wider buckets can obscure readings and lap boundaries, so those streams supply neither means nor laps. A separately recorded device average can qualify for the whole recording when the timer and elapsed clocks match. The service never looks for a best subinterval.
- A repeat climb uses elapsed seconds, lower is better. Confirm the same start, finish and direction on the chosen effort. Require distance within 5% of the saved distance. No route inference or coordinates are required.
- A strength test uses [performed set history](strength-history.md). Compare reps or seconds on set one with the same movement, variant, equipment, counting convention and known total external load or bodyweight. More is better. A prescription alone contributes no result. Validate known equipment totals when defining or revising the protocol. Retests prescribe that same equipment and load.
- Each attempt pins its one-based protocol version. A revision appends a version. Up to 100 versions and 1,000 links fit one benchmark. Sort by local day, then newest attachment first for ties. Show excluded entries with reasons and missing sources to the owner. Every address opens the supporting workout or activity.
- A repeat creates an independent workout with a new attempt on the current protocol. The owner chooses a date in details. An assistant can propose up to twelve explicit dates together. A future test contributes no result until performed.

## Contracts and constraints

[Public protocols and commands](../../packages/contracts/src/benchmark.ts), [attempts](../../packages/contracts/src/benchmark-attempt.ts) and [read responses](../../packages/contracts/src/benchmark-read.ts) are exported from Contracts. The stable citation is `BenchmarkAttemptRef` with `benchmarkId`, `protocolVersion`, `attemptId` and `sourceRevision`. Depending on the source it includes `activityId`, one-based `lap`, `workoutId`, `exerciseId` and `setId`. The digest covers workout revision and selected recording inputs, including stream changes. Re-read before use. Results include `improved` from the shared comparison, with false for a tie or decline and null when there is no eligible comparison. [Consumer fixtures](../../tests/fixtures/benchmarks.ts) show the boundary for interval comparisons and coaching evidence. Arbitrary confirmed sections depend on [#535](https://github.com/bidulelabs/athlete-panel/issues/535). The current selection supports whole recordings and saved laps.

For the #535 handoff, the [server resolver](../../plugins/agent-bridge/benchmark-attempts.ts) accepts Activity Records’ trusted revision reader `(tx, access, activityId) => Promise<string>`. Pass the returned callback as the fourth argument to `compareActivityAttempts(tx, agent, refs, resolve)` in the same authenticated snapshot once the comparison entry point is available on main. [Training](../../plugins/training/benchmark-attempts.ts) verifies two to six ordered eligible references, one current protocol, distinct sources and exact bounds. The first is the baseline. Equal-time power uses seconds and confirmed climbs use metres. A near-distance match can qualify for history without qualifying as an exact interval. The comparison service must check its own source and power access. Its recording revision is independent of the benchmark citation digest. No public request can assert a protocol match.

### Agent Workspace

The [approval rules](adaptive-coaching.md#intended-behavior) apply. `history.benchmarks` permits definitions. Its independent `results`, `define`, `link` and `schedule` choices control comparison, version changes, attaching or detaching, and scheduling. Require training history plus activities for recordings or `includePerformedExercises` for sets. Apply shared dates, sports and selected activity IDs before computing any delta. Link changes require results. When an Analyse connection allows protocol or link proposals, show those operations in the approval summary and receipt even without a planning period. Revisions cannot change a series with unseen attempts. Scheduling also requires planning rights and allowed future dates. Private Full coaching includes eligible choices on selection and reset. The public demo and logging-only connections exclude these grants.

Use the [CLI](../development.md#repeatable-workout-benchmarks) to read definitions with `{}`, results with `benchmarkId`, and the selected source with the same query plus its workout or activity ID. Reads save nothing. Cite the attempt reference, coverage, date, unit, exclusion and owner path. [Agent Bridge](../../plugins/agent-bridge/benchmarks.ts) accepts one operation per proposal. Use the exact read's `contextDigest`, current `expectedRevision` for existing definitions and `source.revision` as `sourceRevision` when attaching. Confirm the same climb before setting `confirmedClimb`. A changed selection, scope, revision, inactive plugin or expired approval requires fresh evidence or access. The owner reviews the diff and affected results and applies the same reviewed evidence or rejects. Changes use the atomic audit and conflict-safe undo flow. Review each subsequent operation against the new state.

## Verification and release details

See the [ownership boundaries](../architecture.md), [storage decision](../decisions/534-workout-benchmarks.md), [skill scenarios](../../tests/unit/benchmark-skills.test.ts), [verification guide](../development.md#verification) and [upgrade steps](../development.md#repeatable-workout-benchmarks). The scenarios above describe synthetic evidence. Keep execution results with the PR.
