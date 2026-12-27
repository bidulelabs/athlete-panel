# Fueling rehearsals and race conditions

## Purpose and scope

Before a long race, decide which intake to practise next. Use **During the race** in Nutrition and the existing Race Review. Keep the ordinary logging path short and usable without an assistant, track or weather service.

## Intended behavior

Specification status: approved for the workflow in [issue 542 and its examples](https://github.com/bidulelabs/athlete-panel/issues/542). The thresholds and limits below are implementation choices.

Compare the plan saved at the time with confirmed intake. Calculate carbohydrate, fluid and explicitly known sodium independently. Products in Settings can change without rewriting earlier evidence. Display stomach comfort, athlete reports, environmental observations and measured performance separately. Show how many sessions qualify and why others were excluded. Never infer a cause, turn a planned serving into a report or claim that a new strategy was tolerated.

Keep advice read-only. Only the owner can log, edit or remove a rehearsal. On request an assistant with scheduling authority can propose a separate rehearsal before a selected race, or a supported nutrition change to one race plan. Changing saved products or settings needs its own permission and proposal. No automatic purchases, health edits, historical weather requests or other provider calls.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| Two 25 g, 250 ml servings and 250 ml of water in 100 minutes | 50 g and 750 ml total, 30 g/h and 450 ml/h. A later label change leaves them intact. | [Domain](../../tests/unit/fueling.test.ts) and [integration](../../tests/integration/fueling.test.ts) |
| Unknown duration, unknown servings, zero, no report, or food outside the plan | Show totals only without time. Omit incomplete rates. Distinguish zero, absent and unplanned. | [Domain](../../tests/unit/fueling.test.ts), [Race Review](../../tests/e2e/race-review.spec.ts) |
| Did not start with a saved plan, or a blank unplanned product name | Hide the intake comparison for a non-start. Ask for a name or explicit removal before saving a product. | [Review form](../../tests/unit/race-review-form.test.ts) |
| One warm run, partial weather or no weather access | No causal claim. Intake stays available under its own grant. | [Integration](../../tests/integration/fueling.test.ts), [coaching scenarios](../../tests/unit/fueling-skills.test.ts) |
| Only results shared, or an overnight race ends beyond approval | No race intake or stomach report. No inference from elapsed time or missing clocks. | [Integration](../../tests/integration/fueling.test.ts) |
| A manual workout is also a race, with training and result access but no activity access | Count one effort even if either report is selected. Keep private link details out of the response. | [Integration](../../tests/integration/fueling.test.ts) |
| Owner reviews a proposed 37.5 g/h trial | Untested. Reject leaves records intact. Changing evidence blocks apply. Approval adds one workout. Undo protects later edits. | [Integration](../../tests/integration/fueling.test.ts) |
| Owner logs and edits on a small phone | Select completed session, enter confirmed servings, save and inspect exact amounts. Keyboard actions also support deletion. | [Nutrition](../../tests/e2e/race-nutrition.spec.ts) |

## Observed implementation

[Race Analysis](../../plugins/race-analysis/fueling.ts) multiplies the frozen label by each reported count, adds plain water only to fluid and scales complete totals by 3600 divided by known positive seconds. Unknown terms yield a labeled subtotal when possible. A missing label on zero servings cannot supply sodium. Rehearsal plans use the performed duration. Review plans use the saved estimate. Reported race rates use shared race clocks, then a finishing result or a shared linked duration. No clock is reconstructed from assumed start times.

The [reader](../../plugins/race-analysis/fueling-read.ts) considers up to 40 recent shared sessions including the selected one. It compares the same sport within 10% of duration. Known terrain must agree and reported effort may differ by at most one point. Unknown effort and terrain are displayed without excluding a session. Count the same linked effort once. A temperature filter uses consistent, current whole-effort reports and air estimates, with warm starting at 20 °C. Watch readings, point samples and reported heat limitations cannot set that band. Where permitted, the first two suitable distinct recordings use a separate equal-time distance comparison without sensors.

## Contracts and constraints

On a connection with [workout dates](agent-training.md#workout-dates), selecting a future race grants no extra training days. Both the scheduled and performed dates must be shared for a rehearsal or a manual workout duration. A rehearsal in a planning read must also fit its requested window. Notes and feedback each require the corresponding history and planning choices. A proposed trial must be inside both the planning period and the approved workout dates. The [fueling tests](../../tests/integration/fueling.test.ts) cover these limits and the original rules for older approvals.

- [Public query and evidence](../../packages/contracts/src/fueling.ts) and [generated reference](../reference/contracts.json). The owner operation and `POST /api/agent/fueling-review` share arithmetic. A read writes no training data. Review can add plain water, one unplanned product snapshot and optional comfort. Older optional fields remain unknown.
- [Planning and history](agent-training.md) require a selected race and `includeRehearsals` for logs within approved dates. Historical race intake separately requires `history.raceHistory.raceIntake.read`, selected races and both date windows. Results, activities, comparisons, [feedback](reported-feedback.md), notes and [effort conditions](effort-conditions.md) retain independent checks. Legacy free-text weather stays with the owner. An unavailable observation does not remove a permitted report.
- Check the entire known interval in both history windows before returning race intake, feedback or counts. This includes the recording start, the longer of elapsed and timer time, and known track boundaries even when the review lacks a finish clock or recording access is withheld. A current link or explicit unlink supersedes the older review snapshot. Crossing an approved boundary invalidates dependent evidence.
- Review clocks require result access. Official time requires structured results. As in [Race History](race-history.md), a manual recording used for race duration requires both activities and training. A shared manual rehearsal can still use its own completion time. The reader uses links internally to count a shared effort once without returning the private recording identifier.
- A rehearsal identifies the source of its performed duration as a manual completion or a linked recording. A withheld duration has no source. The public demo owner can see linked synthetic durations. The demo excludes effort conditions, measured performance comparisons and agent fueling reads.
- [Full coaching](adaptive-coaching.md#intended-behavior) defaults eligible new connections to read historical intake. No retroactive expansion. The [proposal check](../../plugins/agent-bridge/fueling.ts) binds the query, source revisions, grant, eligible plan and trial product to the reviewed change. Recheck at review and apply. Refresh stale evidence and submit again. Keep the existing audit, rejection and conflict-safe undo paths.
- [Architecture](../architecture.md) and [decision record](../decisions/542-fueling-rehearsals.md).

## Verification and release details

Run `pnpm db:migrate` to refresh plugin composition during [the coordinated upgrade](../development.md#fueling-review-upgrade). No new SQL migration or backfill is required. Review the [synthetic verification record](../plans/fueling-rehearsals.md). Equipment, sensors, published results and other private metrics receive no additional access.
