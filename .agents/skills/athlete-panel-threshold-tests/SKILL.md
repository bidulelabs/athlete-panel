---
name: athlete-panel-threshold-tests
description: Guide or evaluate Uphill Athlete aerobic threshold (AeT, heart rate drift) and anaerobic threshold (AnT, sustained time trial) field tests using permitted Athlete Panel recordings or athlete-supplied measurements. Use for test setup, interpreting a test and deciding whether to repeat it.
---

# Evaluate a field test

Identify the test, sport and whether the athlete wants instructions, analysis or a scheduled session. For an ambiguous “threshold test”, ask which effort they did or want to do. Distinguish an easy steady hour from a hard sustained trial. Use the athlete's own protocol when specified and name any differences. These tests give sport-specific field estimates. They do not measure blood lactate or establish medical fitness.

For general instructions or sufficient athlete-supplied measurements, skip data access and go directly to the applicable protocol. For personalized advice, follow [training coaching](../athlete-panel-training-coaching/SKILL.md) on recent training, constraints and current limitations. Respect clinician restrictions. Avoid a hard test during illness, pain or a restricted return to training. Keep the tests on separate rested days. For either test use a reliable chest strap or arm monitor, record continuously and mark the start and end of the effort. Wrist-only data can be noisy. Say so if relevant.

## Read the evidence

1. Reuse confirmed answers and measurements. Follow [training planning](../athlete-panel-training-planning/SKILL.md) for scoped access. Run `pnpm agent history discover` and check activities, dates and `scope.activityComparisons`. Require `heartRateReadings` and heartRate in the applicable sensor selection. Only request `gps` when needed to check outdoor pacing and `gpsCoordinates` is shared. Respect selected recordings and additional race and sensor limits. A treadmill needs confirmed speed and grade, with no GPS request.
2. Run `pnpm agent activity-comparison-options --file options.json` with the sport and date range. Use the exact activity ID and revision. An Apple workout may have heart readings even when `recorded` is false. Resolve ambiguous efforts with the athlete. Establish the measured start and finish after warm-up, excluding cooldown. Never pick the best-looking section retrospectively or infer a lap boundary from a planned workout.
3. Use `pnpm agent activity-samples --file query.json --out page.json`. For example, an hour following 15 minutes of warm-up uses `{"id":"<activity UUID>","revision":"<revision>","streams":["heartRate"],"window":{"from":900,"to":4500}}`. Add `"gps"` to streams only when appropriate. Offsets are elapsed seconds from startedAt, including pauses. Follow each non-null `next` as `after` with otherwise identical input until null. Keep output files private. Discard all pages and refresh selection after a stale result. Never send coordinates to another service or include them in the answer.
4. Use the returned `summary` once for the entire window. It reports time-weighted averages and coverage over the whole effort and both halves. Check timestamps, dropouts, conflicting readings, spikes, pauses, pace changes, terrain and environmental changes. GPS distance covers reliable timed legs only. Compare like durations and terrain. Gaps alone cannot prove stops. Explain any missing seconds. With consequential gaps, implausible HR, interrupted effort or uncertain boundaries, give the supported observations and leave the threshold open.
5. For unavailable access or missing recordings, use the athlete's confirmed test measurements if sufficient. Ask only for missing facts that affect interpretation. Never infer a threshold from age, peak HR, zone totals or a whole workout containing other efforts.

For Apple Health, an empty series can mean a sensor needs owner review. Ask the owner to check **Apple Health → Heart-rate readings to review** or the workout details before unmatched readings expire after 48 hours. Only the owner can confirm a sensor. Do not request private pending readings. After confirmation, refresh the selection and start again.

When `heartRate.aggregation` is `mean-per-second`, `readings` preserves originals and `secondMeans` is the derived series. Use the supplied summary. Do not discard distinct values or combine the two lists. Report `observedSeconds` separately from `coveredSeconds`, which can span short gaps. If the athlete asks for each occupied second to count equally, use `observedAverageBpm` for each half and `summary.observedHeartRateChangePercent`. Name the method. Check sustained workload before interpreting either percentage as drift.

## Aerobic threshold

Follow [Uphill Athlete's drift protocol](https://uphillathlete.com/aerobic-training/heart-rate-drift/). First establish that an hour at conversational effort is manageable. Warm up gradually for about 10–15 minutes until HR settles for 2–3 minutes near the intended easy intensity. Note that stabilized starting HR. Maintain the same speed and incline for 60 uninterrupted minutes on a treadmill, or use a flat, uniform outdoor course. Let HR move freely. Record a midpoint split if possible.

Check that speed and grade stayed comparable across and within both 30-minute halves. Outdoors, use timed distance and elevation or confirmed splits. If they differ materially, explain the confounding change and repeat under steadier conditions. For a steady effort use `summary.heartRateChangePercent`. With athlete-supplied averages A then B in bpm, compute 100 × (B − A) / A. Label it HR drift at fixed pace. Do not equate it with pace-adjusted decoupling.

- From 3.5% through 5% inclusive, the **stabilized starting HR** estimates AeT under this convention. Check the starting readings or ask for the measured value. Neither half's average substitutes for it.
- From 0% up to 3.5% exclusive, the effort was likely below AeT. A rested repeat starting about 5 bpm higher can refine it.
- Above 5%, consider a lower starting effort on a repeat after checking heat, hydration and pacing. Negative drift warrants a review of warm-up, pace and sensor quality. Do not assign an exact threshold from either result.

Compare unrounded values to the limits. For example, a steady hour beginning at 138 bpm with half averages of 140 and 146 gives 4.29% drift and a tentative AeT near 138 bpm.

## Anaerobic threshold

Follow [Uphill Athlete's sustained trial](https://uphillathlete.com/aerobic-training/diy-anaerobic-test/). Arrive fueled and rested, ideally three days clear of hard sessions. Choose 30 minutes for less experienced athletes, 45 for an intermediate trial or 60 for very experienced endurance athletes. Use a sustained ascent, a steep treadmill (the guide suggests 15%) or level ground for trained runners. Warm up easily around or below AeT for 15–20 minutes. Mark the lap and distribute the hardest sustainable effort evenly over the chosen duration.

Confirm that the athlete sustained the hardest effort they could manage for that duration. If they only describe it as hard, state that assumption with a conditional result. Use `summary.whole.heartRate.averageBpm` or the confirmed average for the **entire marked trial** as the AnT estimate. Include the early rise. Discard warm-up and cooldown. Never use peak HR, the last 20 minutes alone or an AeT drift cutoff. If the athlete could not sustain the chosen effort, defer the estimate and suggest a rested retest when ready.

## Report and stop

Give the test, sport, date, exact elapsed bounds, data source, recording ID and revision where available, units, coverage and limitations. Separate measured values, interpretation and whether to repeat. Cite the applicable protocol. Leave profile, zones, benchmarks and calendar untouched. Only on a separate request use the planning workflow for a supported change, with fresh evidence, proper permissions and owner review. A sample page grants no write authority.
