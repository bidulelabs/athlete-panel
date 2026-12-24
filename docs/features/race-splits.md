# Recorded race splits

## Purpose and scope

Open **Races → Analysis → Recorded splits** to see how you moved through one confirmed recording. [Issue #454](https://github.com/bidulelabs/athlete-panel/issues/454) covers distance, terrain, timing, sensor summaries and owner-reviewed coaching suggestions. Reading a split leaves the official result, course, terrain overrides, watch summary and race plan untouched.

## Intended behavior

Choose **1 km**, **5 km**, **1 mile**, **Halves** or **Terrain**. Road starts in the profile's usual distance unit. Trail starts with terrain when elevation exists. All presets remain available. Click a row or press Enter or Space to highlight its interval on the same charts and map. The original metres survive unit and chart-axis changes. The interval link can reopen the selection. Replacing the recording resets the split list to the first page.

A 10.4 km measurement yields ten kilometres and a 400 m partial split. The recording ends where the measurements end, including for a DNF. “Second half” means the second half of measured distance. Compare elapsed times including stops. Treat differences as observations. Steepness, technical ground, hiking and fatigue are different questions.

### Calculation choices in version 1

These thresholds are implementation choices for review. Both the [owner panel](../../plugins/race-analysis/split-panel.tsx) and [agent read](../../plugins/race-analysis/recording-coverage.ts) use the [same calculation](../../plugins/race-analysis/recorded-splits.ts).

- Use the validated [recorded timeline](race-recording-data.md#interval-calculations). Device distance takes priority over GPS. Exclude distances across gaps, resets and pauses, retaining chart coordinates separately. Use the first arrival at a boundary, so a stationary pause belongs to the next split exactly once. Include a terminal stop in the last row. No clock or distance means no pace. An incomplete distance stream suppresses the halves comparison.
- A mile is 1,609.344 m. Interpolate cuts only on continuous edges. Retain the final fraction except for floating point residue up to a micrometre. Report elapsed and cumulative seconds, measured moving pace, ascent and descent, and available time-weighted sensor averages. Watch timer stops take precedence. Without timer evidence, runs of ten or more stationary seconds count as detected stops. Missing time stays unexplained.
- On the chart and in splits, break a GPS-only jump over 100 m and 50 m/s. Ignore cumulative distance beyond 10,000 km. Replace an isolated altitude excursion of at least 10 m from both neighbours with their mean when they agree within 2 m and span at most 30 seconds without a pause, reset or gap on either side. Keep stored samples untouched.
- [Terrain](../../plugins/race-analysis/split-terrain.ts) uses net elevation over consecutive measured windows ending at the first sample at least 50 m away, with a shorter tail. Restart at discontinuities and separate missing elevation. Classify mean grade at the lower-inclusive boundaries −20%, −10%, −3%, 3%, 10% and 20%. Thus −3% is in the central band and 3% begins a climb. Sum actual distances, seconds and continuous ascent and descent in each band. Missing grade and excluded gap time go to **Unavailable**. If the distance signal drops out, assign the missing span’s duration and any continuous elevation change to **Unavailable**. Keep those readings out of measured grades. A stop at a boundary follows the ordinary split rule.
- Merge same-direction windows. A climb or descent needs 150 m and at least 6 m net change. Bridge one interruption shorter than 100 m and below 6 m of change between qualifying slopes of the same direction. Never bridge a gap or missing altitude. Remaining measured low-grade or short rises and dips are labeled **Runnable**, a terrain description only. Vertical speed uses positive ascent on climbs or absolute descent on descents divided by moving hours.
- Compare complete fixed splits with the preceding full split in the same band if mean grades differ by at most two percentage points. Exclude remainders. Compare the first complete sustained slope with the last eligible one in the same direction within those grade limits and a 4:3 length ratio. Use moving seconds per kilometre. Compare halves on elapsed time regardless of slope. Compare times rounded to whole seconds and leave smaller distinctions unexplained. No match means no conclusion. Measurements use millisecond and millimetre precision, so sums may differ by up to 0.001 per rounded term. Display units round separately.

### Agent Workspace

A [scoped read](../ai-agents.md#compare-recorded-splits) requires active race history, activities, selected race and recording dates, recording analysis and `raceAnalysis.splits`. Manual workout coverage also requires training history. Sensor averages require `raceSensors.read`, `raceSensors.splits` and an explicit request. Interval grants are independent. Eligible new private Full coaching approvals show both options selected under the [default rule](adaptive-coaching.md#intended-behavior). The athlete can opt out. Saved grants, narrower profiles, demo limits and race selections stay intact.

The [contracts](../../packages/contracts/src/race-splits.ts) expose unit-tagged aggregates, source, revision, version, stops, coverage and owner links in pages of 50. IDs are stable within the recording stamp, algorithm and preset. The server checks authorization before computing and again before delivery. No raw tracks or coordinates are returned.

An assistant may cite complete rows for a suggested lesson under the existing result and lesson grants. A future pacing proposal needs a separate selected race and a planning window covering that future date. An update can only change pacing and must differ from the saved instructions. For a new plan the owner sees and approves the briefing alongside the pacing. Send other edits separately. Bind the exact target and up to four source rows to the immutable proposal. Recompute the same rows at submission, review and application. A stale recording or missing row returns `stale_context` and requires a fresh proposal. Only the owner can acknowledge and apply, reject or undo under the existing conflict checks.

## Acceptance scenarios

| Input | Expected result | Verification |
| --- | --- | --- |
| 10 km in halves of 26 and 24 minutes | Second half faster by 2 minutes, no empty last row | [Domain fixtures](../../tests/unit/race-splits.test.ts) |
| 300 m ascent in 30 moving minutes | 600 m/h, distinct from flat or unavailable elevation | [Terrain and conservation tests](../../tests/unit/race-splits.test.ts) |
| Missing distance for 15 s during 40 m of ascent between flat stretches | Unavailable includes 15 s and 40 m of ascent. Both measured grades remain flat. | [Terrain tests](../../tests/unit/race-splits.test.ts) |
| Agent repeats the current pacing or also clears gear or aid stations | Reject the proposal before review. A pacing-only update leaves gear and cutoff times intact. | [Approval tests](../../tests/integration/race-matching.test.ts) |
| Select a split on a phone or desktop | Highlight the matching recorded range and keep the selected units | [Chart checks](../../tests/e2e/race-interval-coaching.spec.ts), [route selection](../../tests/e2e/race-matching.spec.ts) and [unit conversion](../../tests/unit/race-splits.test.ts) |
| Old grant, wrong race, expired access or absent sensor scope | Deny the request or omit protected metrics | [Integration tests](../../tests/integration/race-matching.test.ts) |
| DNF with an official partial distance and a shorter watch recording | Splits use measured track length and leave the DNF facts untouched | [Race recording tests](../../tests/integration/race-matching.test.ts) |
| Rejected lesson or replaced pacing evidence | No change to saved reviews or plans | [Proposal checks](../../tests/integration/race-matching.test.ts) |

## Observed implementation

Race analysis derives rows on demand. The [bridge](../../plugins/agent-bridge/split-evidence.ts) checks the selected planning race independently. This adds no provider call, stored split table or automatic plan update. No inference can recover a missing finish, elevation or route section. See the [verification record](../plans/race-splits.md) and [coordinated upgrade](../development.md#race-recording-upgrade).
