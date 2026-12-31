# Feature: Individual heart rate readings and GPS

## Purpose and scope

Decide whether a steady hour supports an aerobic threshold estimate, or a hard sustained climb supports an anaerobic threshold estimate. An agent can also inspect one recorded effort for other questions. A whole-workout average cannot isolate a test from warm-up and cooldown.

## Intended behavior

The owner requested generic individual heart rate and GPS access, default permissions and an Uphill Athlete test skill on 2026-12-28. This scope is approved. The selection rules, sample format, window statistics and Apple walking and hiking support below are implementation choices.

Use the existing recording selection. Private [Full coaching](adaptive-coaching.md#intended-behavior) includes individual heart rate readings for permitted sensors and exact GPS for shared recordings. Show both before approval and on the receipt. Use only the current approval. Renewal keeps its selections. After the [connection reset](../decisions/agent-connection-reset.md), refresh discovery and select the recording again. A read neither fetches provider files nor changes training or thresholds.

Apple Health supplies exact-source, [owner-confirmed](apple-health-import.md#confirm-a-heart-rate-sensor) and [eligible cross-source readings](apple-health-import.md#heart-rate-from-another-source) under the same recording and sensor limits. Pending readings, writer labels and hidden workouts stay private. A competing sensor can suspend an automatic match until the owner selects a source. The agent cannot select one. A changed series invalidates a paged read. Restart from the first page after synchronization finishes.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Full coaching, narrower roles and restricted sensors | Shared recordings include eligible heart rate and GPS under Full coaching. Plan and Analyse exclude both. An excluded recording or sensor remains unavailable after renewal. | [Permission tests](../../tests/unit/coaching-access.test.ts) |
| One Apple run with a warm-up and a steady hour, half averages 140 and 146 bpm | At 900–4500 elapsed seconds return 4.29% HR increase, both averages and coverage. Confirm stable starting HR and pace before estimating AeT. | [Import and read](../../tests/integration/apple-health.test.ts) |
| One consented climb, no GPS shared | A 45-minute sustained trial uses its entire interval mean with coverage. No coordinates appear. | [Window tests](../../tests/unit/activity-samples.test.ts) and [protocol](../../.agents/skills/athlete-panel-threshold-tests/SKILL.md) |
| Old grant, wrong recording, withheld sensor, missing race permission or revoked access | Refuse the requested read. Ordinary history and comparisons remain separate. | [Access tests](../../tests/integration/activity-comparison.test.ts) |
| Heart-only upload or replacement while paging | Reject the old cursor. Refresh the selection and discard all earlier pages. | [Apple tests](../../tests/integration/apple-health.test.ts) |

## Observed implementation

[Agent Bridge](../../plugins/agent-bridge/activity-comparison.ts) authenticates each page and verifies the grant again before delivery. [Activity Records](../../plugins/activity-records/activity-samples.ts) reuses the visible recording check, approved dates, selection, race restrictions and recording revision. It reads stored track points and timed sensor grids. [Apple Health](../../plugins/apple-health/heart-rate-zones.ts) supplies uniquely matched timestamps and bpm through the [instance](../../instance/activity-sources.ts) when enabled. Apple retains matched readings for running, cycling, walking and hiking. The last two support uphill tests. Sport-specific zone charts still require a run or ride. No ambient heart history, provider identifiers, source files, other sensors or notes are included.

## Contracts and constraints

[Query and result](../../packages/contracts/src/activity-samples.ts) · [Recording permissions](../../packages/contracts/src/activity-comparison.ts) · [Command and rollout](../development.md#individual-activity-samples) · [Ownership](../decisions/activity-samples.md)

- Require shared activity history and recording comparisons. Select all recordings in scope or up to 20. A single recording suffices with a permitted sample stream. Comparisons still require distinct efforts. Individual HR also depends on the global and per-recording heart rate sensor. GPS has an independent switch. Race-linked activities require shared race history, a selected race and race intervals, plus interval sensors for HR. No cross-provider substitution.
- Query one ID and revision. Explicitly request one or both streams. The optional window uses inclusive elapsed seconds from the UTC start. Each page carries up to 2,000 entries per requested stream. Preserve the query and pass the returned next cursor as after. A changed grant, revision, selection, window or matched readings invalidates continuation.
- HR retains individual bpm or missing grid slots. A recording grid can already be aggregated. GPS preserves stored GPX order, segment starts, decimal degrees and optional elevation in metres. Untimed points have null elapsed time and appear only on unwindowed reads. A missing source yields an empty series. The service never infers missing measurements from summary values.
- The [window calculation](../../plugins/activity-records/sample-intervals.ts) uses all pages' underlying measurements. It weights the earlier HR by elapsed time to the next valid reading up to 30 seconds apart. Missing or conflicting values interrupt coverage. GPS distance prorates legs at window edges and excludes breaks, gaps over 15 seconds and jumps over 150 metres. For distance, identical repeated positions at one time count once. Omit both legs touching conflicting positions or a segment boundary at the same instant. Reversed or missing timestamps leave distance unknown. Preserve all original fixes. Report covered seconds for each stream independently. Half-to-half HR change is a percentage of the first mean, meaningful for drift only at steady workload. The [skill](../../.agents/skills/athlete-panel-threshold-tests/SKILL.md) checks protocol and limitations.

For automatically matched or owner-confirmed high-rate readings, `heartRate.aggregation` is `mean-per-second`. The original `readings` and derived `secondMeans` page independently using the same offset. Read until `next` is null. The raw `total` counts original samples. Both lists include the query endpoints. Summaries use the full series before pagination. Each half includes its start and excludes its end when counting observations.

- `averageBpm`, `coveredSeconds` and `heartRateChangePercent` use elapsed intervals between the per-second means. Short gaps count as spanned time.
- `observedAverageBpm`, `observedSeconds` and `observedHeartRateChangePercent` give each occupied second equal weight. Missing seconds have no observations. Neither method infers the sensor model or proves that effort was steady.

## Upgrade

Upgrade Activity Records 2.29 and Apple Health 1.9 together with the web app, worker, plugin manager and downloadable CLI. Follow the [coordinated upgrade and rollback instructions](../development.md#apple-heart-rate-matching). The migration step refreshes the installed composition and applies Apple Health migrations 005 and 006 when enabled. Existing recording and sensor grants keep their scope.

See [local verification](../plans/activity-samples.md).
