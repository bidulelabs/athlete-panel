# Compare recorded activities

## Purpose and scope

Decide whether a familiar climb, steady run or power interval is improving, and whether a time gain came from moving faster or spending less time stopped. Use the existing recording inspector. [Race edition comparison](race-comparisons.md) retains its separate selection, official results and permissions.

## Intended behavior

Specification status is approved for the [issue and reviewed examples](https://github.com/bidulelabs/athlete-panel/issues/535). The numerical cutoffs and request limits below are implementation choices. The separate [ownership decision](../decisions/535-activity-comparisons.md) is proposed.

Offer **Compare** when there are two recorded efforts of the same sport. Start with a pair. Allow changing the baseline, choosing corresponding sections and inspecting a smaller interval on both. Show the difference, movement, stops and uncertainty. Keep source facts available separately when alignment fails. Display units must preserve the measurement. Leave larger selections to the agent.

Use stored recordings only. Preserve source order, revisions, method and bounds. Reject unauthorized explicit choices without substitution. Keep private notes, provider identifiers, raw samples and locations out of comparison results. [Individual readings and GPS](activity-samples.md) use a separate query and permissions. Follow [Agent Workspace access](adaptive-coaching.md#intended-behavior). Reading a comparison saves nothing and grants no changes.

For [warm and mild comparisons](effort-conditions.md), filter the same measured intervals using an explicit temperature threshold, source and coverage rule. Require independent observation rights. Replaying a grouped citation also revalidates the condition revisions.

## Acceptance scenarios

| Situation | Observable result | Verification |
| --- | --- | --- |
| Two 2 km sections take 600 and 570 seconds | 30 s faster and 5% less elapsed, 10 s less moving and 20 s less stopped. Reversing uses 570 as the denominator. A zero baseline yields no percentage. | [Domain](../../tests/unit/activity-comparison.test.ts) |
| Select 250–1750 m, then display miles | Both bounds stay fixed. Details show 0.16–1.09 mi. Escape returns focus to Compare. | [Keyboard and browser](../../tests/e2e/activity-comparisons.spec.ts) |
| Loop, gap, unknown distance, duplicate recording, incompatible sport or conflicting clocks | Give a reason and suppress misleading deltas. Preserve independently readable summary facts. | [Domain](../../tests/unit/activity-comparison.test.ts) |
| Timed interval with a conflicting total distance | Suppress distance, pace, grade, detected movement and stops. A valid timed power comparison remains usable. A distance conflict cannot support a workout change. | [Calculation](../../tests/unit/activity-comparison.test.ts) and [proposal replay](../../tests/integration/activity-comparison.test.ts) |
| The same 20 s stop on both recordings spans multiple chart samples | Mark both recordings even when the time differences cancel. Only the owner receives these locations. | [Calculation and rendering](../../tests/unit/activity-comparison.test.ts) |
| Three allowed repeats, one sensor withheld | Keep the ordered selection. Omit the unshared sensor everywhere. Reject a withheld primary metric, out-of-scope recording or revoked access. Do not deliver if the grant expires during computation. | [Integration](../../tests/integration/activity-comparison.test.ts) |
| A cited stream is replaced before applying a workout change | Review requires refresh. Applying fails and rejection remains possible. An unchanged proposal needs separate authorization and owner confirmation. | [Integration](../../tests/integration/activity-comparison.test.ts) |

## Observed implementation

[Activity Records](../../plugins/activity-records/activity-comparison.ts) resolves visible recordings and linked races before calculation. The [dialog](../../plugins/activity-records/comparison-view.tsx) starts with the latest available same-sport partner, equal distance or a timed comparison when distance is unavailable. Use **Change activity** to choose a baseline and match method. Open **Advanced options** for start offsets, metric and length. **Interval** supports drag, keyboard and explicit endpoints. The elapsed and moving curves show cumulative differences from the section start. Interval rows use the selected bounds. Only the owner receives chart points and source-specific stop locations. Stop positions use the full section axis. Time selections clip durations at both boundaries. The chart keeps up to 100 stops per source and reports any additional count. Totals include all stops.

[Measurement](../../plugins/activity-records/comparison-trace.ts) uses the stored grid or continuous timed GPX. A summary alone cannot establish interval performance. Stationary runs of at least 10 seconds are detected stops. Missing time stays unexplained. A reset, missing distance or discontinuity before a distance boundary can invalidate the location. Summary duration must agree within one sampling period, and total distance within 5% or 10 m, whichever is greater. The distance tolerance applies on both axes. If the total conflicts, a distance selection cannot be located. A timed selection retains the clock and its sensor averages, with a specific distance exclusion and no derived motion. Sensor changes require 90% coverage per side and sufficient samples. A power interval needs a complete metered one-second grid. Wider buckets, gap-filled iGPSPORT samples and zero readings that could represent dropouts cannot establish an average. Use the recorded elapsed clock including pauses. A continuous timestamped route can verify a legacy recording. A timer alone cannot establish elapsed time.

[Matching](../../plugins/activity-records/compare-recordings.ts) distinguishes exact equality on the requested axis from evidence of the same terrain. Confirmed sections need unique directed overlap in both directions. Similar gradient is approximate and requires complete elevation, consistent direction and grade band, and at most two percentage points difference. Device changes are cautions. Conditions and effort may differ.

## Contracts and constraints

[Version 1](../../packages/contracts/src/activity-comparison.ts) binds two to six distinct recording IDs and opaque revisions, an explicit baseline, sport, method, primary metric, direction, sensors, individual offsets and a common length. An optional relative window clips both ends. Use seconds for equal time and metres otherwise. Minimums are 30 seconds and, for distance matching, 100 m. [Shared rows](../../packages/contracts/src/performance-comparison.ts) are selected minus baseline. Use `intervals` for actual bounds, measured facts, provenance and coverage, `matches` and pair exclusions for suitability, and `ownerPath` for the whole selection. Consumers should retain the returned version and evidence together. Never infer a trend from exclusions.

The [agent read](agent-training.md#activity-comparison-read) checks every side and intersects sensor choices. [Evidence replay](../../plugins/agent-bridge/activity-comparison.ts) binds the grant, query, revisions and observations to one requested future workout or compatible benchmark proposal. Changing recording data, links or access requires fresh evidence. See [architecture](../architecture.md) and [the decision](../decisions/535-activity-comparisons.md).

### Recorded benchmarks

The same read accepts `{ attempts: BenchmarkAttemptRef[] }`. In [benchmark history](workout-benchmarks.md), **Compare recorded attempts** opens the latest two eligible recorded efforts. The agent can select two to six ordered references, baseline first. [Training](../../plugins/training/benchmark-attempts.ts) verifies one current protocol, eligibility, exact bounds and distinct recordings. Power tests use seconds and confirmed climbs use metres. Strength attempts and near-distance matches remain in benchmark history. A verified 200 W whole effort and 210 W lap show +10 W and +5%. A 600 s timer with 660 s elapsed is 30 s slower than a 630 s elapsed climb.

The [agent resolver](../../plugins/agent-bridge/benchmark-attempts.ts) requires benchmark results and training history alongside each recording and power permission. In one snapshot [Activity Records](../../plugins/activity-records/activity-attempts.ts) resolves the ordered attempts with independent recording revisions. Exact device and lap measurements establish the protocol result only. No chart, movement or stopped time is inferred from a protocol value. The comparison link pins the references, protocol and recording revisions. Missing, hidden or stale attempts invalidate the selection.

For downstream consumers, use `activityComparisonResultSchema`, `matches[].improved` and `evidence` together. The improvement flag is null for contextual metrics and unavailable comparisons. `evidence.protocol` retains ordered references, protocol revision and selection stamp when applicable. [Proposal replay](../../plugins/agent-bridge/benchmarks.ts) also checks the destination context and authority. One compatible benchmark definition or revision requires define rights. Scheduling requires schedule rights and planning dates. A protocol citation for an existing benchmark must refer to that benchmark. Review the exact command, sources and dates. A conflict requires a new read. See [resolver, review and undo tests](../../tests/integration/benchmarks.test.ts).

## Discrepancies and open questions

Only whole recordings and saved laps can currently establish protocol membership. An arbitrary section remains an ordinary activity comparison.

## Verification and release details

Use the [shared synthetic climbs](../../tests/fixtures/activity-comparisons.ts), the [verification guide](../development.md#verification) and [coordinated upgrade](../development.md#activity-comparison-upgrade). See the [execution record](../plans/activity-comparisons.md) for run results and limits.
