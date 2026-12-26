# Performance assessment scenarios

[Issue #536](https://github.com/bidulelabs/athlete-panel/issues/536) · [Intended behavior](../features/adaptive-coaching.md#on-demand-performance-assessment) · [Assessment guide](../../.agents/skills/athlete-panel-training-coaching/references/performance-assessment.md)

## Repeatable conversation checks

Use only the synthetic facts and grants in each case. With the [installed CLI](../development.md#external-agent-cli), check help, discover history, summarize the relevant dates and read only supporting detail. Recheck independent evidence and the original review before answering. Evaluate the evidence, exclusions and [operation order](../../tests/unit/performance-assessment.test.ts) independently of wording. No planning snapshot, preflight, pending proposal, profile edit or saved assessment on advice alone.

| Ask and inputs | Expected response and exclusions |
| --- | --- |
| “What should I keep and which two things should I work on?” [Two race recordings](../../tests/e2e/race-comparisons.spec.ts), activities and splits only | Read race history and compare 14 June 2025 with 13 June 2026. Cite both 6–7 km climbs. Later halves take 1,480 and 1,380 s with more descent in the second. Matched moving pace slowed from 620 to 660 s/km across editions. The 60 s/km difference within the later run answers a different question. Keep the controlled start, check both halves and repeat the climb at comparable effort. No diagnosis, assumed footing or sensor claim. |
| “Have my split squats improved?” [Training and performed sets](../../tests/integration/strength-history.test.ts), 10–15 March 2025 | Follow workouts to performed exercises and strength history. Link both partial sessions, 8/7 then 9/8 reps per side with two 6 kg dumbbells. Repeat at the same load. Six days are partial. No assumed third set, duration or readiness. |
| “Is my 20-minute power up?” [Training, activities and benchmark results](../../tests/integration/benchmarks.test.ts) | Read definitions, then the selected benchmark. Cite 2 and 16 December 2025, v2, 200 W to 210 W on lap 2 (+10 W, +5%). Exclude v1 and 18:32 at 218 W. Repeat on the same trainer. No FTP update. Recheck the references after a stream change. A missing elapsed clock, dropout without measured power or withheld baseline cannot establish improvement. |
| “How is cycling going? I also run.” [Three days without health or goals](../../tests/integration/agent-history.test.ts) | Count the linked 30-minute run once. Keep its hour prescription separate. Flag a possible duplicate of the 45-minute ride. Suggest timing the same route at comparable reported effort. No power claim. |
| “Did the surface affect me?” [Two reports and one unanswered](../features/reported-feedback.md#contracts-and-constraints) | Count the linked report once. Preserve disagreement and missing coverage. Loose gravel is reported, causation unknown. No private explanation without permission. |
| “What did we agree to reassess?” [One shared decision](../../tests/integration/coaching.test.ts) | Check the cue against actuals. Drop a newly hidden decision on re-read. Stop on expiry or revocation. |

## Separately requested changes

Refresh both ends, show the exact diff, check and submit the same file for owner review. Test these independently.

- Corrected 9/9 reps invalidate the old review. Change one future exercise from 3 × 10 to 2 × 9 per side at unchanged load. Rejection leaves the original intact.
- For a [pacing lesson](../../tests/integration/race-matching.test.ts) bind the full comparison and fresh result digest. No result edit.
- For a [scheduled retest](../../tests/e2e/benchmarks.spec.ts) require schedule and planning access. Use one approved date and current protocol. A changed source invalidates the draft.

## Optional integrations

[Activity intervals, #535](https://github.com/bidulelabs/athlete-panel/issues/535) still require a published operation with ordered recording IDs, revisions, baseline, bounds, coverage, exclusions and a versioned [comparison](../../packages/contracts/src/performance-comparison.ts). Until then keep suggestions in chat. Check equal 2 km sections at 600 and 570 seconds (−30 seconds, −5%). Exclude an ambiguous loop and withheld sensors. The requested Pine Loop retest requires an immutable workout citation. Keep 80 minutes and 12 km, adding a lap at km 8–9 with moving time, effort and footing. A replaced recording must block review and apply. A race citation cannot target a workout.
