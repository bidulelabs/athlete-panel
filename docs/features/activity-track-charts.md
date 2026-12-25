# Feature: Activity track charts

## Purpose and scope

Opening an activity shows measured totals and heart-rate zone time, but nothing about the shape of the session. This feature is the recording itself: a speed graph read against the elevation profile, heart rate on the same time axis instead of only time in zone, a route map beside the chart, and time in power and in cadence for a session recorded with those sensors.

This document specifies all of it: the stored recording, and the three screens that read it — track analysis with its Overlay/Stacked toggle, the route map linked to the chart cursor, and the power and cadence zone tabs.

Outside scope: power curves and the cross-activity mean-maximal table ([Charts](charts.md), issue 463), normalized power, TSS, interval detection, segment matching, and comparing two activities. Coordinates stay in `activity_records.routes`; this row holds no position.

## Intended behavior

Specification status: implemented and verified against synthetic fixtures.
Requirement source: [Issue 486](https://github.com/bidulelabs/athlete-panel/issues/486), all four scope items. The owner decided, before implementation, to build on the open [#467](https://github.com/bidulelabs/athlete-panel/pull/467) rather than ahead of it, and then to deliver the whole issue in one pull request rather than splitting the ingest from the reading screens.

### The stored recording

One row per activity holds every series the device recorded, in `activity_records.power_streams`, under the thinning and the one-row-per-activity key [ADR 062](../decisions/062-recorded-power-streams.md) established and [ADR 065](../decisions/065-recorded-activity-streams.md) widens.

1. A recording keeps its watts, cumulative distance, heart rate, cadence, speed over the ground, elevation and a lap index per sample. Every series has one value per stored sample and is indexed by the row's own sample interval.
2. **A missing reading is missing, never nought.** A series the recording never carried at all is absent (SQL null). A reading the sensor failed to take is null *inside* the series. The two are different and both survive storage and thinning, because a reader has to draw "no sensor" and "the sensor said nothing" differently, and must never draw either as a value.
3. Heart rate starts at one beat a minute. A head unit writes nought when the strap drops out, and nought beats is not a measurement. Cadence and speed do start at nought, which is a rider coasting or standing still.
4. Thinning averages what was actually measured and yields a dropout for a bucket that was entirely dropout. A lap index is carried, never averaged: a bucket straddling a lap boundary belongs to the lap it started in.
5. The sample grid is the recording's own, read off the records rather than assumed to be one second, and never finer than the recording. A head unit that sampled every four seconds is stored on a four-second grid; one that sampled every three or five seconds, which no supported grid matches, is stored on the next grid no finer than that rather than on a finer one with invented gaps in it. A slot holding several readings takes their mean; a cumulative distance takes the furthest reading in the slot.
6. **A slot the device wrote no record for keeps the reading in force**, for up to three times the recording's cadence, after which the recording has genuinely stopped. A record the device did write whose sensor field is empty is a dropout and is never filled in, and the held reading is forgotten rather than carried past it.
7. **A recording with no power meter is stored, and gets no power curve.** It is kept for its heart rate, speed and cadence. It must not be read back as a ride held at nought watts, nor counted among the metered rides a critical-power fit takes its confidence from. A ride that loses its power meter on re-import loses its curve with it.
8. Re-importing a recording replaces it. The ingest interface `savePowerStream` stays provider-agnostic: an importer with only watts submits what it always did.

### Reading the recording

The activity detail shows a **Track** section for an activity that has a stored recording, and nothing at all for one that has not — which is every activity imported before the store existed, and every provider that does not fill it. The recording is read through one owner-only operation that lays every series on a single drawing grid; [ADR 066](../decisions/066-reading-a-recording.md) records why the server does the laying out.

9. **Every series is on one grid.** A single cursor position addresses the speed, the heart rate, the elevation and the place on the route at the same instant. The grid is at most 1500 points, which for a ride over about twenty-five minutes is coarser than the recording.
10. **The figures beside a line are measured over the whole recording.** Average, maximum, lowest, seconds recorded and seconds in dropout come from the stored samples, not from the drawn points, so thinning never moves a number and resizing the window never changes one.
11. **A sensor dropout is a break in the line and a hatched band**, never a nought, with a caption naming the stretch and saying what the figures cover. A single missed sample is a break without a band.
11a. **A recording pause is not a dropout.** A rider who stops and stops the head unit with them leaves every series empty at the same slots. That is told apart from a sensor failing, gets no band, and is reported once underneath as the stops it was. Watts being recorded settles it the other way: power cannot be measured while nobody is riding, so whatever else went quiet the recording did not stop, and the bands stand. A recording carrying only one series that can be empty cannot tell the two apart and reports no pause. Distance never answers the question: it is stored as an odometer of plain numbers, so a gap in it reads as nought, and that nought is carried forward to the furthest the rider had travelled rather than read as the start line again.
12. **Overlay or Stacked.** Overlay draws the chosen series over one plot, with the chips that choose them; Stacked gives **every series the recording carried** a lane of its own, with its own header, scale and figures and the elevation repeated faintly behind, and shows no chips at all — a lane each is the choice. The axis, the cursor and the window all survive the switch.
13. **Time or distance.** On the distance axis the points are spaced by how far the rider had travelled, so a rider halted at a junction stays at one place instead of being stretched across the chart. The distance axis is offered only for a recording that carried distance.
14. **A series the recording does not carry is named, not hidden.** Its chip reads "not recorded" and cannot be chosen. Stacked gives it no lane, because an empty lane says the ride was flat when it only says nothing was measured.
15. **The chart zooms.** A two-hundred-kilometre ride drawn whole is a smear: a reader drags out a stretch to look at it, and the chart redraws over that window. The window is read off the axis the reader is looking at, never off sample numbers: on the distance axis half the plot is half the distance, which on a ride that crawled up a col and flew back down is nowhere near the halfway sample. A stop leaves a run of samples at one distance, so a window's near end takes the first of that run and its far end the last, and a drag can only reach what it was drawn over. Where the odometer stood still across the whole window there is no distance to place anything along, and both the drawing and the choosing fall back to the clock. The figures beside every series follow the window and say so. The ways back out are a click on the plot, which steps the window wider around the point clicked, a double click, which returns the whole ride, a **Whole ride** control, and a strip under the chart showing the ride with the window on it, which can be dragged. The window never narrows past twelve drawn points and never leaves the recording. Window figures are read off the drawn points, so they are accurate to within one of them.
16. **The route is drawn beside the chart**, with the chart's cursor moving a dot along it, placed by how far the rider had travelled rather than by sample number — the one measure the recording and the stored route agree on. A window narrower than the whole ride is drawn over the rest of the route, which steps back behind it; the whole ride picks out nothing, because dimming a route to highlight all of it only says the route is dim. Neither does a window the odometer stood still through: its two ends are one place, and there is no stretch to pick out.
17. **The route zooms, pans and opens full size.** Dragging moves it, a double click and the + and − controls zoom it, and a control opens it in a dialog at the size a long ride needs. Tiles are requested again for the window on show, up to the finest zoom the layers publish, so zooming in sharpens the map instead of magnifying it. A whole route asks for exactly the tiles it asked for before. Every stroke is scaled by how far in the view is, so a route zoomed in stays a line rather than swelling to cover the map it was opened to inspect.
18. **Map tiles stay off until the athlete turns them on.** The base map is the one Race Analysis draws, moved beside the stored routes and shared, so the sentence explaining what a tile request discloses has one home. An activity with no stored route gets no map, and a route outside IGN's coverage gets the line with no tiles under it.
19. **Laps** are listed when the device marked more than one: the ground the lap went over, a thumbnail of its shape, its time, distance, average and maximum speed, average power, average and maximum heart rate, net elevation and elevation gained. The ground is the lap's net elevation over its distance, with a glyph for it: a climb from three percent up, a descent from three percent down, level ground between. Three percent, because a road lap rarely averages more and almost nothing in a day in the hills would read as a climb at five. The thumbnail is the lap's elevation evenly sampled, because an average gradient cannot tell one steady drag from two walls with a valley between them; every lap is drawn against the lowest and highest point of the ride, so the column reads down. A lap whose strap said nothing reads "—", not nought; a lap with no elevation is named as having no terrain rather than as flat and gets no thumbnail; and a ride recorded with no power meter reads "—" for average power rather than 0 W, which would claim a measurement nobody took.
20. **Zone analysis** has a **Power** tab and a **Cadence** tab, each shown only when that series was recorded. Each leads with what the ride held — average and maximum power against the FTP, average and maximum cadence with the time pedalling and coasting — above the diagram that says where it held it, because a distribution never answers how hard a ride was. Bounds come from the athlete profile, never from the provider: a ride with watts and no FTP in the profile keeps its Power tab and says what is missing. Cadence reports its average over the turning crank and counts coasting separately. Heart-rate zones keep their existing place above.
21. **The summary above the chart answers for the same recording.** A ride's stored duration is the time that elapsed, stops and all, so a distance divided by it reads slower than the ride was and slower than the speed line below it. Where the recording measured speed, that measurement is the average speed in the summary, the seconds it measured movement are shown beside the elapsed hours as moving time, and the cadence average over the turning crank is shown as average cadence. Normalized power, intensity factor and TSS sit with the other figures rather than inside **More details**. A measurement the activity does not carry reads "—", as it already does in the lap table.
22. **One lane on a phone**, the route above the chart, 44px targets and the readout pinned under the plot. The section lays itself out against its own width, not the window's, so it reads the same in a dialog on a desktop.
23. The cursor is reachable from the keyboard, and the readout keeps its place whether or not the cursor is on the chart, so moving onto the chart reads the ride rather than shifting it. The keyboard cursor runs over the window on show.
24. **Elevation is drawn as ground, against the ground it was ridden over.** The fill runs from the crest of the window down, and its base is the low point of what is on show rather than sea level: a ride between 417 and 684 metres drawn from nought is a grey smear in the top third of the plot. Each unbroken stretch is closed on its own base, so a ride with a stop in it gets no diagonal ghost across its profile.

Mockups, in both themes with synthetic data, are under `docs/design/mockups/activity-charts/`.

## Acceptance scenarios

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
| A stored recording is read for the detail | Every series on one grid of at most 1500 points, with the route and the zone tables beside it | [`tests/integration/igpsport.test.ts`](../../tests/integration/igpsport.test.ts), "reads the stored recording back as one chart"; [`tests/unit/activity-track.test.ts`](../../tests/unit/activity-track.test.ts), "puts every recorded series on one grid" |
| An activity has no stored recording | The read answers with nothing, and the detail shows no Track section | Integration, "offers no chart for an activity that has no recording" |
| Anyone but the owner asks for a recording | Refused | Integration, "keeps a recording away from anyone but the owner" |
| A recording twice as long as the drawing grid, holding one spike | The line is thinned, and the maximum beside it is still the spike | Unit, "measures the figures over the whole recording, not over the drawn points" |
| A strap dropped out for fifteen seconds | One hatched stretch, the average over what was recorded, and the seconds in dropout named | Unit, "reports a sensor dropout as a stretch rather than as a low reading" |
| One sample was missed | A break in the line and no band | Unit, "does not band a single missed sample" |
| A rider halted at a junction, on the distance axis | The stopped samples stay at one place instead of stretching across the chart | Unit, "does not stretch a stop across the distance axis" |
| A range is selected over the harder half of a ride | The figures follow the selection and are marked as doing so | Unit, "reads the figures off the selection and says so" |
| A range falls entirely inside a dropout | No figure, rather than nought | Unit, "reports no figure for a range where the sensor said nothing" |
| Four laps, one of them with no strap | Four rows, and "—" where the strap said nothing | Unit, "measures each lap over the samples that fall in it" and "names a lap with no heart rate rather than inventing one" |
| A long shallow climb, and an altimeter wobbling by half a metre on the flat | The climb is counted and the wobble is not | Unit, "counts a long shallow climb" and "counts only a real climb, not a metre of altimeter noise" |
| A ride with watts, and a profile with an FTP | Seven zones with the profile's bounds in watts, and the seconds in each | Unit, "counts the seconds in each power zone against the profile bounds" |
| A ride with watts, and a profile with no FTP | The Power tab stays, and says to set an FTP | Unit, "says why there are no zones when the profile has no FTP" |
| A ride that coasted for twenty seconds | The cadence average covers the turning crank, and the coasting is reported beside it | Unit, "reports coasting beside the cadence average rather than inside it" |
| An activity whose stored route cannot be parsed | No map, and the chart is unaffected | Unit, "ignores a route file it cannot read rather than refusing the chart" |
| The cursor sits at 38 minutes | The dot on the route is at the point the rider had reached by distance | Unit, "places the cursor on the route by how far the rider had travelled" |
| A rider stopped for fifteen seconds and the head unit stopped with them | One pause reported, and no hatched band | [`tests/unit/activity-track.test.ts`](../../tests/unit/activity-track.test.ts), "tells a recording that stopped from a strap that came loose" |
| A strap failed for fifteen seconds while the recording went on | One hatched band, and no pause | Same file, "still bands one sensor that failed while the recording went on" |
| A ride that stood still for a quarter of its recording | The moving seconds cover the rest; a recording with no speed reports none | Same file, "counts the seconds the rider was actually moving" and "reports no moving time for a recording that carried no speed" |
| A reader drags out a stretch, then pinches it to nothing | The window is never narrower than twelve points and never leaves the recording | Same file, "never zooms into a window too narrow to draw" and "holds the window inside the recording however far it is dragged" |
| A window over the second half of a ride | The drawn points run the width of the plot and the figures follow them | Same file, "zooms the drawing without moving the figures of the whole recording" and "reads the figures off the window and says so" |
| A ride with a stop in it, drawn as ground | One closed fill per unbroken stretch, and a base above sea level | Same file, "closes the fill under each unbroken stretch, not once across the gaps" and "draws ground against its own low point, not against sea level" |
| A lap up a col, the lap back down it, and a lap over rollers | Climb, descent and flat, with the rollers still counting their metres gained | Same file, "reads a col as a climb and the road back down as a descent" and "reads a lap that gives its climbing back as flat, with the metres still counted" |
| A lap with no elevation recorded | No terrain named, rather than flat, and no thumbnail | Same file, "names no terrain for a lap with no elevation to read it from" and "draws no profile for a lap with no elevation to shape it" |
| One steady drag, and two walls with a valley between them | The thumbnails differ, though the average gradient does not | Same file, "carries the shape of the lap, not only its average gradient" |
| A lap of a ride recorded with no power meter | No average power, rather than 0 W | Same file, "reports no average power for a lap of a ride recorded without a power meter" |
| A lap spanning a stop | Measured over the ground actually covered, not back to the start line | Same file, "measures a lap that spans a stop over the ground it actually covered" and "carries the odometer across a stop instead of reading it as the start line" |
| Watts recorded while every other sensor is silent | Bands for each silent sensor, and no stop reported | Same file, "is not a stop while the rider is still putting watts through the pedals" |
| A reader drags the right half of the distance axis on a ride that crawled up and flew down | The window is the second half of the distance, not of the samples | Same file, "reads a drag off the axis it was drawn on, not off the sample numbers" |
| A drag from the left edge of a window that begins inside a stop | The window keeps its near end, rather than reaching back to the start of the stop | Same file, "keeps a drag inside the stretch it was drawn over, even across a stop" |
| A window wholly inside a stop | Drawn and chosen on the clock, and the route is left alone | Same file, "falls back to the clock where the rider never moved" |
| A reader zooms into one village of a route | Tiles are asked for again at a finer zoom, at most four a side, never past what the relief layer publishes | [`tests/unit/race-base-map.test.ts`](../../tests/unit/race-base-map.test.ts), "asks for finer tiles once a reader has zoomed into part of the route" |
| The whole route is shown | Exactly the tiles it asked for before this change | Same file, "uses the highest zoom for a short route and covers the whole drawing" |

## Observed implementation

The store, the iGPSPORT ingest and the three reading screens are implemented.

- Migration `plugins/activity-records/migrations/011-activity-streams.sql` adds `heart_rate_bpm`, `cadence_rpm`, `speed_mps`, `lap_index` and `elevation_meters` to `activity_records.power_streams`.
- `packages/contracts/src/power.ts` carries the widened `powerStreamInputSchema`, with the new series defaulting to null and bounded per sensor, and `PowerStreamSubmission` as what an importer hands in.
- `plugins/activity-records/power-curve.ts` thins every series in one pass; `plugins/activity-records/power-repository.ts` writes and reads the columns and keeps the curve to recordings that measured watts.
- `plugins/igpsport/fit.ts` reads the series and the laps off `recordMesgs` and `lapMesgs`; `plugins/igpsport/import.ts` saves them with the ride, and clears them when a replacement recording carries none.
- `plugins/activity-records/recording-cadence.ts` holds the gap detection now shared by the trainer and iGPSPORT importers.
- `packages/contracts/src/activity-track.ts` is the read contract; `plugins/activity-records/activity-track.ts` is the owner-only operation and all of its arithmetic — the drawing grid, the figures, dropout spans, laps, power zones, the cadence table and the route placed by distance.
- `plugins/activity-records/track-presentation.ts` holds the pure drawing maths: axis positions, scales, broken lines and per-stretch fills, the window on show and its clamping, lap terrain and labels. `track-chart.tsx`, `track-map.tsx`, `track-laps.tsx`, `track-zones.tsx` and `activity-track-view.tsx` are the screens, styled by `activity-track.css`; `activity-metrics.tsx` places the section in the detail and reads the recording through `use-activity-track.ts`, so the summary and the chart answer from one row.
- `plugins/activity-records/track-points.ts` reads positions back off a stored GPX, narrowly, for drawing only.
- `plugins/activity-records/base-map.ts`, `base-map-view.tsx` and `base-map.css` are the base map moved down from Race Analysis, which now re-exports them from its own paths.

Evidence: `pnpm check` (format, lint, registry, contracts, skills, boundaries, both typechecks, unit tests, docs) and `pnpm test:integration` on the synthetic test database; `pnpm build`. The screens were checked in a browser against a synthetic recorded ride, on a desktop and at 375px, in both themes: overlay and stacked, both axes, the cursor and its readout, a dragged range, the laps table and both zone tabs. Results are in the pull request record.
Limits: verified against synthetic FIT fixtures built with the Garmin FIT SDK encoder and a synthetic seeded ride, never against a real device file or a real account. The storage growth in ADR 065 is a prediction, not a measurement. Map tiles were never requested, so the base map behind a route is unverified here; the Race Analysis figure that shares it is unchanged. No automated browser test covers the chart.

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
- Rationale: [ADR 065](../decisions/065-recorded-activity-streams.md), widening [ADR 062](../decisions/062-recorded-power-streams.md).

Privacy: these series are measurements of the owner's body and follow [ADR 048](../decisions/048-trainer-recordings.md) — they stay out of workspace state, audit payloads and agent payloads, exactly as the trainer samples and the watts already do. Nothing here is readable by an agent connection.

## Verification and release details

[Development and verification guide](../development.md#verification)

Fixtures: `tests/fixtures/igpsport.ts` builds synthetic FIT files with optional heart rate, cadence, speed, distance, laps, a strap dropout, a stretch with no records at all, and a sample interval. No real ride, device file or account appears in a fixture.

Release: this adds **Activity records migration 010** and a new plugin version, so `pnpm db:migrate` must run before web and worker restart together. The migration only adds nullable columns, so an existing stream row stays readable and keeps its curve; no reimport is needed, but a ride imported before this version carries none of the new series until it is imported again.

Implementation and rollout tracking: [Issue 486](https://github.com/bidulelabs/athlete-panel/issues/486).
