# Compare race editions and terrain

## Purpose and scope

[Issue #455 and approved examples](https://github.com/bidulelabs/athlete-panel/issues/455) ask where time changed and whether the athlete should revisit pacing on a specific part of the course. This is a read of past performances. The pre-race scenario comparison, forecasts, stage scoring, automatic edition membership, provider retrieval and automatic edits are outside this workflow.

## Intended behavior

Open **Compare** on a [history row](race-history.md) or in [Analysis](race-recording-data.md). Choose another event using its date, outcome, type, distance, ascent, timing sources and the reasons for suggesting it. No track or AI connection is needed. **Edit races** adds, removes or reorders events and sets a baseline. Swapping recomputes every difference. For larger sets, choose a pair to inspect and a metric for the chronological trend. On a phone expand one group, inspect the links, then use **Back to comparison**. Copy link retains the ordered selection, baseline, metric and detail settings. The owner must sign in. Removed or inaccessible events require a revised selection.

Read official finish and watch time separately. Independently entered start and finish clocks supply an owner elapsed row even when official and watch times are present. A logged workout has its own row. A DNF retains available distance and recorded measurements. A partial effort cannot establish a finish. A negative elapsed change over the same distance means less time. Use **More measurements** for moving pace, ascent, stops, coverage and permitted sensor averages. Missing time stays unexplained. Inspect **Matched climbs**, **Matched descents** or **Pacing & stops** for measured sections and the links to the original bounds. Early versus late is within a single effort. Grade alone cannot establish equal terrain difficulty. A change does not establish a cause.

## Acceptance scenarios

| Situation | Expected result | Verification |
| --- | --- | --- |
| 50:00 and 47:30 on confirmed editions, different watch times | −2:30 and −5% official. Reversed, +2:30 and +5.3% at display precision | [Browser and CLI](../../tests/e2e/race-comparisons.spec.ts) |
| 10 km and 12 km with the same title, DNF, zero stop baseline, or duplicate recording | Explain exclusions, preserve facts, omit unsupported percentages and finish comparisons | [Domain tests](../../tests/unit/race-comparison.test.ts) |
| Faster second half, 10 and 11 minute equal kilometre climbs | Show both observations and the +1:00/km moving pace change | [Synthetic FIT](../../tests/fixtures/race-recording.ts) |
| Reversed, repeated or interrupted track, changed start | Only unique directed overlap supports local changes | [Route fixtures](../../tests/unit/race-comparison.test.ts) |
| Missing race grant, denied sensors or a stale source | Deny the selection, omit protected readings or block the dependent proposal respectively | [Integration checks](../../tests/integration/race-matching.test.ts) |

## Observed implementation

[Race analysis](../../plugins/race-analysis/race-comparison.ts) projects scoped history and reads the existing recording store in a snapshot. Charts use the existing owner recording and interval selection. No comparison table is stored. The following v1 thresholds and response bounds are implementation choices.

- Two to six distinct IDs. Suggestions return 20 choices per page. Confirmed series take priority. Same course requires matching series, variant, race type and confirmed distance. Broad similarity uses matching type, distances within 10% and ascent density within 5 m/km. Read recording metadata in one batch for the selected race and the visible page, checking the recording date and overnight coverage. On each page, prefer pairs with at least 90% elevation sample coverage and no known timing gaps. Titles only support search.
- Signed delta equals selected minus baseline. Percent is 100 times the change divided by a positive baseline. Values use seconds, metres and units on each row. Changes round to three decimals before display. The trend needs three eligible finishes including the baseline. Official and owner clocks count distinct race events. Recorded trends count each linked activity and each measured sample stream once, including copies on two non-baseline events. Official time is never derived from another clock.
- [Recorded splits](race-splits.md) supply kilometres, halves, terrain and coverage. Include the first and last 20 kilometres and 19 sustained slopes on long traces. A gap or a measured distance difference above 5% from the confirmed course or summary limits whole-recording conclusions. A watch distance outside that tolerance keeps the raw duration without a watch-time comparison. A GPS gap can interrupt local matching independently of device distance.
- The [route matcher](../../plugins/race-analysis/comparison-overlap.ts) samples continuous fixes at 25 m, with at most 24,000 anchors per trace. Ignore edges over 150 m. Reject nonunique passes separated by more than 100 m inside a 30 m search radius, reversals, interruptions and drift over 35 m. Require complete corresponding splits of like kind and similar length. Without paired GPS use only confirmed continuous distance bounds within 25 m. A changed start can align one kilometre to a different ordinal. Shorter overlap that does not cover a reliable split remains unassigned. Never add overlapping halves, kilometres and slopes together.
- [Section comparison](../../plugins/race-analysis/comparison-sections.ts) starts with the first complete sustained slope and compares the last eligible one. Same direction and grade band, within two percentage points and a 4:3 length ratio. Trim to the shorter length from both starts, recheck grade, and identify clipped ranges by the split ID followed by `@` and metres. Offer up to three further candidates. Use ascent or descent per moving hour. Sensor means follow [recording coverage rules](race-recording-data.md#interval-calculations).

## Contracts and constraints

The [versioned result](../../packages/contracts/src/performance-comparison.ts) is independent of plugins. [Race-specific output](../../packages/contracts/src/race-comparison.ts) adds identities, outcomes, source stamps, split bounds, exclusions and evidence. See [Agent Workspace](agent-training.md#race-comparison-read) and [the CLI example](../ai-agents.md#compare-race-editions) for permissions and approval. The [decision](../decisions/455-race-comparisons.md) records ownership and replay.

## Verification and release details

See the [task record](../plans/race-comparisons.md) for actual checks and the [upgrade procedure](../development.md#race-comparison-upgrade). No new permission, migration or provider download.
