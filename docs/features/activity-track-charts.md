# Feature: Activity track charts

## Purpose and scope

Opening an activity shows measured totals and heart-rate zone time, but nothing about the shape of the session. This feature is the recording itself: a speed graph read against the elevation profile, heart rate on the same time axis instead of only time in zone, a route map beside the chart, and time in power and in cadence for a session recorded with those sensors.

This document currently specifies **the first part only: storing the recording**. The reading screens named in [issue 486](https://github.com/bidulelabs/athlete-panel/issues/486) — track analysis with its Overlay/Stacked toggle, the route map linked to the chart cursor, and the power and cadence zone tabs — are **not implemented**, and their requirements here stay draft.

Outside scope: power curves and the cross-activity mean-maximal table ([Charts](charts.md), issue 463), normalized power, TSS, interval detection, segment matching, and comparing two activities. Coordinates stay in `activity_records.routes`; this row holds no position.

## Intended behavior

Specification status: draft. The stored recording below is implemented and verified; every requirement about reading it is proposed and awaits the owner's agreement on the mockups.
Requirement source: [Issue 486](https://github.com/bidulelabs/athlete-panel/issues/486), whose proposed scope item 1 — widen the stream store and fill it from the iGPSPORT FIT — is what this version implements. Scope items 2 to 4 are quoted here as proposed behavior, not as approved requirements. The owner decided, before implementation, to build on the open [#467](https://github.com/bidulelabs/athlete-panel/pull/467) rather than ahead of it, and to deliver the ingest before the reading screens.

### The stored recording — implemented

One row per activity holds every series the device recorded, in `activity_records.power_streams`, under the thinning and the one-row-per-activity key [ADR 061](../decisions/061-recorded-power-streams.md) established and [ADR 062](../decisions/062-recorded-activity-streams.md) widens.

1. A recording keeps its watts, cumulative distance, heart rate, cadence, speed over the ground and a lap index per sample. Every series has one value per stored sample and is indexed by the row's own sample interval.
2. **A missing reading is missing, never nought.** A series the recording never carried at all is absent (SQL null). A reading the sensor failed to take is null *inside* the series. The two are different and both survive storage and thinning, because a reader has to draw "no sensor" and "the sensor said nothing" differently, and must never draw either as a value.
3. Heart rate starts at one beat a minute. A head unit writes nought when the strap drops out, and nought beats is not a measurement. Cadence and speed do start at nought, which is a rider coasting or standing still.
4. Thinning averages what was actually measured and yields a dropout for a bucket that was entirely dropout. A lap index is carried, never averaged: a bucket straddling a lap boundary belongs to the lap it started in.
5. The sample grid is the recording's own, read off the records rather than assumed to be one second, and never finer than the recording. A head unit that sampled every four seconds is stored on a four-second grid; one that sampled every three or five seconds, which no supported grid matches, is stored on the next grid no finer than that rather than on a finer one with invented gaps in it. A slot holding several readings takes their mean; a cumulative distance takes the furthest reading in the slot.
6. **A slot the device wrote no record for keeps the reading in force**, for up to three times the recording's cadence, after which the recording has genuinely stopped. A record the device did write whose sensor field is empty is a dropout and is never filled in, and the held reading is forgotten rather than carried past it.
7. **A recording with no power meter is stored, and gets no power curve.** It is kept for its heart rate, speed and cadence. It must not be read back as a ride held at nought watts, nor counted among the metered rides a critical-power fit takes its confidence from. A ride that loses its power meter on re-import loses its curve with it.
8. Re-importing a recording replaces it. The ingest interface `savePowerStream` stays provider-agnostic: an importer with only watts submits what it always did.

### Reading the recording — proposed, not implemented

Quoted from issue 486 so the stored shape can be checked against what will read it. None of this is built.

- **Track analysis** in the activity detail, with an Overlay/Stacked toggle beside the time/distance control. Series selection, cursor, selected range and axis choice survive the switch, and the arrangement is remembered for the next activity. A sensor dropout is a break in the line plus a hatched band, never a nought.
- **Route map** beside the chart, reusing `plugins/race-analysis/base-map.ts`, with the chart cursor moving a dot on the route and a selected range framing its stretch. IGN tiles cover France only; the fallback of drawing the route with no tiles under it is already written.
- **Zone analysis** with a **Power** tab and a **Cadence** tab, shown only when those streams exist. Bounds come from the athlete profile, never from the provider. Heart-rate zones keep their existing place.
- On a phone, one lane at a time with a metric selector, 44px targets and the readout pinned under the plot.

Mockups, in both themes with synthetic data, are on the `docs/activity-track-charts-mockups` branch under `docs/design/mockups/activity-charts/`.

## Acceptance scenarios

Implemented behavior only. Proposed reading behavior has no scenarios until its requirements are agreed.

| Situation or input | Expected observable result | Verification approach or reference |
| --- | --- | --- |
| An iGPSPORT FIT recorded with power, strap, cadence and speed is imported | Every series is stored on one grid, and the mean-maximal table is derived from the watts | [`tests/integration/igpsport.test.ts`](../../tests/integration/igpsport.test.ts), "stores every series the device recorded" |
| The same recording is imported again, longer | One row, replaced, with every series at the new length | Same file, "replaces the stored recording when the same ride is imported again" |
| A ride recorded with no power meter is imported | Stream row stored for its other series; no row in `power_curves` | Same file, "keeps a ride with no power meter out of the power curve" |
| A ride with a curve is re-imported from a head unit with no power meter | The stale curve is removed rather than read as this ride's | Same file, "drops a stale curve when the replacement ride carries no power" |
| A FIT with fewer than two usable records | Nothing is stored | Same file, "stores nothing for a file that holds too few records" |
| A device wrote nought beats for five seconds | Those samples are null, and the readings either side are unchanged | [`tests/unit/activity-streams.test.ts`](../../tests/unit/activity-streams.test.ts), "tells a sensor that was never there from one that dropped out" |
| A ride was recorded with no strap and no cadence sensor | Those series are absent, not a run of nulls | Same file, same scenario |
| A recording that sampled every four seconds | Stored on a four-second grid, with no false dropouts | Same file, "reads a recording that sampled less often than every second" |
| A recording sampled every 1, 2, 3, 4, 5 or 10 seconds | Stored on the finest grid no finer than the recording, with no invented gap, and the watts the rider actually held | Same file, "invents no gap in a recording sampled every %i seconds" |
| Several readings share one slot | Their mean is stored, not the last of them | Same file, "averages the readings that share a slot" |
| The device skipped a couple of records while the sensors kept working | The reading in force covers those slots | Same file, "holds a reading across a slot the device skipped" |
| The device wrote records with an empty heart-rate field | Those slots stay dropouts, and the watts through them are untouched | Same file, same scenario |
| The recording stopped for twelve seconds | The held reading is dropped rather than carried, and picks up again afterwards | Same file, "stops holding a reading once the recording has genuinely stopped" |
| A recording longer than one row holds | Every series thinned in step with the watts; an all-dropout bucket stays a dropout; a lap boundary resolves to the earlier lap | Same file, "thinning a recording that outgrows the row" |
| An importer submits a series of the wrong length, or nought beats a minute | Refused at the contract boundary with a named field | Same file, "the contract at the ingest boundary" |

## Observed implementation

The store and the iGPSPORT ingest are implemented. Nothing reads the new series yet.

- Migration `plugins/activity-records/migrations/011-activity-streams.sql` adds `heart_rate_bpm`, `cadence_rpm`, `speed_mps` and `lap_index` to `activity_records.power_streams`.
- `packages/contracts/src/power.ts` carries the widened `powerStreamInputSchema`, with the new series defaulting to null and bounded per sensor, and `PowerStreamSubmission` as what an importer hands in.
- `plugins/activity-records/power-curve.ts` thins every series in one pass; `plugins/activity-records/power-repository.ts` writes and reads the columns and keeps the curve to recordings that measured watts.
- `plugins/igpsport/fit.ts` reads the series and the laps off `recordMesgs` and `lapMesgs`; `plugins/igpsport/import.ts` saves them with the ride, and clears them when a replacement recording carries none.
- `plugins/activity-records/recording-cadence.ts` holds the gap detection now shared by the trainer and iGPSPORT importers.

Evidence: `pnpm check` (format, lint, registry, contracts, skills, boundaries, both typechecks, unit tests, docs) and `pnpm test:integration` on the synthetic test database; `pnpm build`. Results are in the pull request record.
Limits: verified against synthetic FIT fixtures built with the Garmin FIT SDK encoder, never against a real device file or a real account. The storage growth in ADR 062 is a prediction, not a measurement. No reading screen exists, so nothing has been checked in a browser or in either theme.

## Discrepancies and open questions

- Expected behavior and source: issue 486 says the store should be filled "from the iGPSPORT FIT first, then Garmin's FIT, then Apple Health for what it supplies", on the grounds that `plugins/garmin/route.ts` "already extracts the original `.fit` from the Personal API archive, so the same parser applies".
- Observed behavior and evidence: the parser does apply, but there is no Garmin FIT at import time. `downloadGarminRaceFile` (`plugins/garmin/service.ts`) is reached only from `withRecordedRoutes` (`instance/recorded-route.ts`), inside an owner-approved race-matching decision, and it is rate-limited. Garmin's ordinary import carries summary data only. Apple Health is further off: it has no power or cadence at all, and its heart rate arrives in a **separate** call (`importHeartRateSamples`), matched to workout windows afterwards and swept for up to `unmatchedLifetimeHours`, so a workout's samples are not available when the workout is imported.
- Impact: iGPSPORT is the only provider filling the store. A Garmin or Apple Health ride has no track chart, and **Pacing** sees only iGPSPORT and Trainer rides.
- Resolution: decision needed from the owner. For Garmin, whether to save the streams opportunistically when a FIT is already being downloaded for race matching, or to add a deliberate per-activity download with its own permission and rate budget. For Apple Health, whether the stream row may be rebuilt as parts arrive, which is a change to the write path rather than a new reader.

- Expected behavior and source: the framework expects one decision per ADR number.
- Observed behavior and evidence: `docs/decisions/` holds both `059-cycling-pacing-model.md` (from #467) and `059-igpsport-stored-credential.md` (from the merged #466). The collision arrived with the merge of `main` into #467's branch and predates this change.
- Impact: two accepted decisions share a number, and the changelog links one of them by that number.
- Resolution: renumbering belongs to the owner of #467, whose branch carries the other 059. Not corrected here.

## Contracts and constraints

- Contract or entry point: [`packages/contracts/src/power.ts`](../../packages/contracts/src/power.ts) — `powerStreamInputSchema`, `PowerStreamSubmission`, `streamSeriesKeys` and the per-sensor bounds.
- Architecture: [Activity records](../architecture.md).
- Rationale: [ADR 062](../decisions/062-recorded-activity-streams.md), widening [ADR 061](../decisions/061-recorded-power-streams.md).

Privacy: these series are measurements of the owner's body and follow [ADR 048](../decisions/048-trainer-recordings.md) — they stay out of workspace state, audit payloads and agent payloads, exactly as the trainer samples and the watts already do. Nothing here is readable by an agent connection.

## Verification and release details

[Development and verification guide](../development.md#verification)

Fixtures: `tests/fixtures/igpsport.ts` builds synthetic FIT files with optional heart rate, cadence, speed, distance, laps, a strap dropout, a stretch with no records at all, and a sample interval. No real ride, device file or account appears in a fixture.

Release: this adds **Activity records migration 010** and a new plugin version, so `pnpm db:migrate` must run before web and worker restart together. The migration only adds nullable columns, so an existing stream row stays readable and keeps its curve; no reimport is needed, but a ride imported before this version carries none of the new series until it is imported again.

Implementation and rollout tracking: [Issue 486](https://github.com/bidulelabs/athlete-panel/issues/486).
