# ADR 062: Widen the recorded stream to the series a session's shape is read from

## Record — required

Status: accepted
Recorded on: 2026-12-23
Status basis: Owner instruction to implement [issue 486](https://github.com/bidulelabs/athlete-panel/issues/486), whose proposed scope names "widen #467's `power_streams` and `savePowerStream` to carry speed, heart rate, cadence and a lap index beside the watts, under the same thinning" as its first item. The owner chose, before implementation, to build on the open [#467](https://github.com/bidulelabs/athlete-panel/pull/467) rather than ahead of it, and to deliver the ingest before the reading screens.

## Context — required

[ADR 061](061-recorded-power-streams.md) created `activity_records.power_streams` and deliberately kept it to two series: "Only watts and distance are kept: no heart rate, no cadence, no coordinates." That was the right boundary for what it was built for, pacing a cycling race in watts.

Issue 486 asks for something the per-activity totals cannot answer: the shape of one session. A speed graph read against the elevation profile, heart rate on the same time axis instead of only time in zone, and time in power and in cadence. Every one of those needs a reading per sample, and only the watts and the distance exist today.

Constraints and material assumptions:

- Heart rate per sample exists nowhere else. `activity_records.trainer_rides.heart_samples` holds it for Trainer rides alone; everywhere else heart rate is time in zone.
- `activity_records.routes` holds one GPX per activity. Enough for the map, the elevation profile and a speed derived from position, and nothing else.
- A sensor drops out. A chart that draws a dropout as nought says the rider's heart stopped, so the distinction has to survive storage, thinning and reading.
- Coasting is nought watts, and standing still is nought metres a second. Those are measurements and must not be confused with the gap above.
- Nothing filled the store at all. `savePowerStream` had one caller, Trainer, so **Pacing** stayed in its "record more rides with power" state on a real instance whatever was ridden outdoors.

## Decision and rationale — required

One row per activity keeps every series of the recording, so the store is widened rather than joined by a second one.

Migration `011-activity-streams.sql` adds four columns to `activity_records.power_streams`: `heart_rate_bpm`, `cadence_rpm`, `speed_mps` and `lap_index`. Each is one value per stored sample, indexed by the row's own `sample_seconds`, and each is thinned in step with the watts by the same pass. `savePowerStream` stays the one provider-agnostic ingest interface; the new series default to null, so an importer that has only watts submits exactly what it did before.

Three rules carry the "missing is missing" requirement through:

- **An absent column is a sensor that was never there. A null inside a series is a dropout.** A ride recorded without a strap stores `heart_rate_bpm` as SQL null; a ride whose strap cut out for five seconds stores five nulls inside the array. Readers need both, and only this shape gives them both.
- **A bucket that was all dropout stays a dropout.** Thinning averages what was actually measured and yields null when a whole bucket was a gap, rather than averaging a null as nought.
- **Watts keep the older convention,** counting a dropout as nought, because the mean-maximal table derived in the same write was defined on that and a power meter reports coasting the same way. This is the one series where the two are deliberately alike, and ADR 061 already says so.

A lap is a label rather than a quantity, so a bucket straddling a lap boundary is attributed to the lap it started in; averaging two lap numbers would name a lap that never ran.

**A recording with no power meter gets a stream row and no curve.** The store now accepts rides nobody measured watts on, for the sake of their heart rate, speed and cadence, which breaks ADR 061's invariant that a stored stream always has its derived table. Keeping the curve would be worse: a ride with no power meter would be read back as a ride the athlete held nought on, and counted among the metered rides a critical-power fit draws its confidence from. A recording that loses its power meter on re-import loses its curve with it.

**The grid comes from the recording's own cadence, and is never finer than it.** A head unit sampling every four seconds, laid on a grid of one, leaves three slots in four empty — which the mean-maximal table would read as nought watts and quietly report a quarter of what the rider held, and which a chart would draw as a dropout covering three quarters of the ride. The gap-detection `densePowerSeries` already used for trainer rides moved to `plugins/activity-records/recording-cadence.ts` and is now shared by both importers.

Detecting the cadence is necessary but not sufficient, and the first implementation here got it wrong in a way worth recording. It chose the widest supported step *at or below* the cadence, on the reasoning that a finer grid preserves more of the recording. For a cadence that is not one of the supported steps — three or five seconds, which is what smart recording produces — that reasoning inverts: a three-second recording on a two-second grid leaves every other slot empty, and a steady 210 W ride reads back as 140 W. The grid is therefore the **finest supported step no finer than the recording**, so a slot always holds a reading; a slot holding several takes their mean rather than the last of them. Cumulative distance takes the furthest reading in the slot, being a position rather than a rate. Found by automated review on the pull request and verified by reproduction before the fix.

**A slot with no record is filled; a record with no reading is not.** The two look alike and are opposite. A device recording every ten seconds has no eight-second step to sit on, so some slots get no record at all while every sensor was working — the reading in force is what was true then, and it is carried for up to three times the recording's cadence, after which the recording has genuinely stopped. A record the device did write, whose heart-rate field is empty, is a strap that dropped out: that is never filled, and the held reading is forgotten rather than resurrected into the slots after it. Carrying a value across a real sensor failure invents beats nobody measured; leaving a gap where the device was merely slow destroys a measurement.

The table keeps the name `power_streams`, which is now a misnomer. Renaming it would touch three stacked changes that already read it ([#469](https://github.com/bidulelabs/athlete-panel/pull/469), [#470](https://github.com/bidulelabs/athlete-panel/pull/470), [#471](https://github.com/bidulelabs/athlete-panel/pull/471)) for no behavioural gain; the name is recorded here as historical and a rename is cheap once that stack has landed.

The first caller is the **iGPSPORT** importer, which already decoded the FIT and already walked the very `recordMesgs` these fields sit in. That makes it the cheapest provider, which is what issue 486 says, and it gives the pacing plan of #467 its first outdoor caller.

## Consequences — required

- Benefits: one session's shape becomes readable — speed, heart rate, cadence, power and laps on one time axis. Heart rate per sample exists outside Trainer for the first time. **Pacing** and the power curve get their first outdoor rides. Any importer gains the series by filling fields it already parses.
- Costs and risks: a row grows by roughly four series, so a ride's stored samples grow about threefold against ADR 061's prediction of under 100 MB for a decade on this instance (prediction, not measured). The `power_streams` name no longer says what the table holds. ADR 061's "a stored stream always has its table" no longer holds, by the deliberate exception above, so any future reader of `power_curves` must not infer a stream's absence from a missing curve. Garmin and Apple Health remain unfilled, for the reasons below.
- Reconsider when: the stack above #467 lands and the table can be renamed; or a provider needs a series this row has no column for, which would argue for one `jsonb` of named series instead of a column each.

## Alternatives — conditional

- **A second table for the non-power series.** Rejected, and argued against in issue 486 itself: two rows per recording, two thinning passes that must agree on `sample_seconds`, and every reader joining them to draw one cursor.
- **Keep the original FIT and re-derive on demand.** Rejected for the reasons ADR 061 gives — `.fit` is never committed, parsing is expensive, and an importer-specific format in the store ties the model to one provider. The owner's decision on issue 486 kept the thinned stream only.
- **One `jsonb` object of named series rather than a column each.** Rejected for now: a column is typed, indexable and says in the schema what it holds, and the set of series a recording can carry is small and slow-moving. Named in "Reconsider when" above.
- **Nulls as nought, with a separate mask of where the gaps were.** Rejected: two structures that must stay the same length, where one nullable array already says it.

## Relationships — conditional

- Related decision: [ADR 061](061-recorded-power-streams.md), whose "watts and distance only" scope this record widens, and whose reasoning for the stream and its derived table otherwise stands.
- Related decision: [ADR 048](048-trainer-recordings.md), which keeps measurement series out of workspace and agent payloads; these columns follow it.
- Related requirements: [Activity track charts](../features/activity-track-charts.md), [Cycling race pacing](../features/cycling-race-pacing.md).
