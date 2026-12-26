# Conditions during an effort

## Purpose and scope

Decide whether two performances are worth comparing when the weather or surface differed. The [approved examples and issue](https://github.com/bidulelabs/athlete-panel/issues/537) show why a watch reading, the athlete’s experience and an estimate of air temperature need separate sources. This covers completed efforts. Forecasts, planned cycling weather and race scenario assumptions stay in their own workflows.

## Intended behavior

Show one optional summary in a completed workout, activity details and Race Review. Expand to check or correct the athlete’s report, enter an available historical station or grid estimate, inspect device coverage or compare recorded activities. Reuse [reported feedback](reported-feedback.md) for whether heat limited the athlete. A missing answer leaves that question open. No weather question blocks completion or review.

Allow partial entries. Keep temperature in the supplied °C or °F, relative humidity in percent, wind speed and direction, and the reported surface when known. A value of zero is meaningful. Identify the source, local observation time when known and coverage as a point, interval, whole effort or unknown. Elapsed offsets can cross midnight. Display conflicts, gaps and stale observations. A point measurement does not describe the rest of a long race. A watch can be affected by body heat.

Use the [recorded comparison](activity-comparisons.md) for the actual interval and elapsed difference. A start comparison needs two known, current readings from the same source category at the start. For groups, choose a source, coverage rule, temperature threshold and unit. The unit defaults to the athlete’s profile unless the comparison specifies a unit. Warm means at or above the threshold, mild means below it. Compare only eligible efforts with the selected coverage. Show dates, units, sample counts, included and excluded efforts, reasons, links and limitations. Avoid causal claims and automatic time adjustments.

## Acceptance scenarios

| Situation | Expected result | Evidence |
| --- | --- | --- |
| Log only humidity or enter 0 °C | Missing temperature stays unknown. Zero displays as 32 °F and the original stays intact. | [Measurements](../../tests/unit/effort-conditions.test.ts) |
| The athlete reports heat, air is estimated at 28 °C and the watch reads 31–34 °C with a 12 minute gap | Sources stay distinct. The chart leaves a gap. A start sample cannot establish complete device coverage. | [Browser workflow](../../tests/e2e/effort-conditions.spec.ts) and measurements |
| A client submits a forecast or lookup option | Reject it before dispatch. Existing observations and comparisons remain readable without contacting any provider. | [Domain and access tests](../../tests/integration/activity-comparison.test.ts) |
| An effort crosses a shared date boundary or a race, observation or comparison right is absent | Deny before returning any counts or restricted details. Private feedback notes stay out of condition evidence. | Domain and access tests |
| Three comparable climbs have two start reports, one at the threshold | Show one per group and one excluded. Correcting a report invalidates a dependent workout draft. | Domain and access tests |
| The owner reviews a proposed report, then changes the same report | Refresh stale drafts. Preserve later changes when undo conflicts. | Domain and access tests and browser workflow |
| A manual workout shares an overnight race with a private result | Both paths hide start and derived observation times, including in agent previews and after relinking. Owners retain the original record. | [Clock and source tests](../../tests/integration/effort-condition-clocks.test.ts) |
| The unlinked race runs from 23:30 to 01:00 | Sharing the first date alone is insufficient. With both dates and results approved, elapsed time is 5,400 seconds. Reject later offsets. | Clock and source tests |
| A race FIT file has a gap and an activity GPX has different temperatures | The recording keeps its gap. The source and format remain visible. | Clock and source tests |

## Observed implementation

[Training](../../plugins/training/condition-parent.ts) resolves performed workouts, current race links and the permitted heat answer. [Activity Records](../../plugins/activity-records/effort-conditions.ts) stores one revisioned report and one optional historical estimate on the effective parent. A linked race or workout normally shares the recording. A direct entry saved before linking remains on its original parent. Changing links never moves the saved entry. Use the original recording to inspect an entry left behind by unlinking.

[Measurement rules](../../plugins/activity-records/condition-measurements.ts) read timestamped GPX air temperature extensions when retained and optional temperature samples alongside stored race FIT or GPX samples. Prefer the retained race recording when it has a temperature series. Otherwise use the activity route GPX when available. Label the chosen origin and format. Never fill gaps from the other stream. Preserve the source data. Credit up to one typical sample period, capped at 60 seconds, before the next timestamp. Leave missing spans open. The whole-effort device mean is time weighted and requires a known elapsed duration with no gaps for grouping. A start group uses a sample at the start. The owner chart is bounded to 500 segments and falls back to text for fragmented recordings. Evidence includes total gaps and the first 100 spans. Display rounding leaves input precision intact.

Manual entry uses the existing authenticated server. An open draft can wait for reconnection. There is no background save, provider configuration, network weather request or inferred location. Older imports without retained temperature remain unknown. External historical lookup is deferred. Any future integration requires a separate owner action showing the provider and minimum time and coarse location disclosure first. Never send a route or give an agent consent authority.

Use the stored race time zone for review clocks. On an unrecorded finished race, Training’s `reviewedRaceSeconds` supplies elapsed time when the clocks are unambiguous. A finish day can constrain dates even when elapsed time is unknown. Official time alone cannot establish the finish instant.

## Contracts and constraints

[Public schemas](../../packages/contracts/src/effort-conditions.ts) and [generated reference](../reference/contracts.json) define the handoff for [#542](https://github.com/bidulelabs/athlete-panel/issues/542). `conditionTargetSchema` accepts a kind of `activity`, `workout` or `race` and the corresponding UUID. Race IDs identify events. `effortConditionsSchema` returns `EffortConditions` with date, nullable start and elapsed time, observations with source, values, coverage, observation instant and staleness, optional device and heat evidence, warnings, `ownerPath` and `contextDigest`. The [agent read](../../plugins/agent-bridge/effort-conditions.ts) is `POST /api/agent/effort-conditions`. Use the scoped read for downstream analysis. Titles, notes, plot, coordinates, route, time zone and provider credentials stay out of this projection.

Apply the [Agent Workspace access rules](adaptive-coaching.md#intended-behavior). Require `history.conditions.read` and every applicable parent, date, race and recording selection. Recheck live grants, expiry and plugins. Heat requires shared workout follow-up or race feedback. The public demo excludes conditions. Eligible new private Full coaching approvals include read and proposal permissions on initial selection, reselection and reset. The summary, receipt and Connected agents reflect opt-outs. Existing grants and narrower defaults stay unchanged.

The active race and its `raceResults.read` right govern disclosure of review clocks through either a workout or a race. Check the finish against both date ranges even when results are hidden. Validate point and interval ends against the known duration. Store the source of a new observation’s clock independently of the storage target. Suppress unverified historical times, including older manual entries without attribution, from agent observations, comparison citations and both sides of proposal previews. Owner audit and undo retain the original values.

The ordinary activity query accepts `conditions` using `conditionGroupingSchema`. Require independent comparison and applicable sensor and race rights. `evidence.conditions` carries the grouped result and per-effort revisions. A read saves nothing. A separately requested future workout requires planning rights, unchanged comparison evidence and eligible observations in both groups.

Only `history.conditions.propose` permits a single `conditions.report` command with the read’s target, complete reported values or explicit null to remove, and the fresh context digest on the proposal. Compare before and after against the evidence at review and apply. Require explicit owner confirmation. Rejection writes no observation. Apply and undo use audited changes and revision checks. Neither path edits recorded measurements or estimates.

## Verification and release details

Plugin versions changed for Activity Records, Training, Race analysis and Agent Bridge. Run `pnpm db:migrate` to refresh composition. Existing observations need no backfill.

See the [verification record](../plans/effort-conditions.md), [ownership decision](../decisions/537-effort-conditions.md), [CLI example](../ai-agents.md#compare-efforts-by-conditions) and [upgrade steps](../development.md#effort-conditions-upgrade).
