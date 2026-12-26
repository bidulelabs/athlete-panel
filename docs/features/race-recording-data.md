# Recorded race measurements

## Purpose and scope

A race summary can tell you your finishing time. To check whether your watch captured a stop, you need its timer events. [Issue #453](https://github.com/bidulelabs/athlete-panel/issues/453) saves measured data for one confirmed recording. Analysis lets the owner inspect a point, compare sections and review the evidence for a lesson.

## Intended behavior

Open a past race and choose **Find matching activities**. Confirm a provider track or select one race and upload a GPX or FIT. A file can stand alone. For a timestamped upload, check that the first sample falls on the race date in the profile time zone. A FIT containing timed measurements without a usable GPS route can be saved without a map. Fewer than two fixes, stationary coordinates and GPS trails shorter than 100 m use this fallback. Device distance alone cannot qualify a route. Timed positions or a measured pause can supply evidence even without other sensors. A clock with no measurements or completed pause is insufficient. Available position samples remain in the private recording. Invalid files still fail validation. The race shows sample count, measured series, gaps and available recorded pause duration. A route without timestamps stays usable as a map. A summary or a copy of the planned course supplies no measured series.

Reselecting the same activity without importing a route preserves its separate FIT measurements. If the activity is unchanged, choose **Skip this race**. Changing activities, explicitly unlinking or importing a replacement detaches the previous measurements. Both the owner's confirmation and the proposal review show the effect before saving. Undo restores the previous association when its revisions still match.

[Matching](race-matching.md) uses local history. Only confirmed race imports or owner application of an authorized route proposal may retrieve missing Garmin tracks. For a previously saved Garmin track, select the current activity and choose **Enrich recording from Garmin** if available. Review and confirm the download. The original must reproduce the exact saved GPX and add measurements. A rejected file, missing original, changed activity, revoked proposal, rate limit or failed parse leaves the existing link, course and review intact. Subsequent imports reuse the same confirmed original locally. Apple Health and iGPSPORT use existing activity tracks only. No background fetch or automatic historical backfill runs.

### Measurements and quality

- Processing version 1 keeps ordered UTC timestamps in milliseconds. Elapsed seconds span the first through last sample, including gaps and pauses. Equal times retain input order. New uploads and original downloads with backward clocks or spans over 30 days are rejected. Only when reusing an already saved provider GPX with this clock problem, validate the geometry separately and import a map without timestamps or measurements. The original stored route remains unchanged.
- Store available position in degrees, altitude in metres, cumulative device distance in metres, heart rate in beats per minute and cadence in recorded cycles per minute. GPX reads point-level TrackPointExtension hr and cad. FIT reads record messages and timer events from one activity. No interpolation, cadence doubling, smoothing, merging of separate sensors or reconstruction from averages occurs.
- Missing readings remain null. Untimed points count toward missing timestamps and may still supply route geometry. A segment boundary, intervening untimed point or interval over 60 seconds starts a break in the measured sequence. Future calculations must exclude unsupported spans. Position dropout also precludes calculating a distance between separated GPS points.
- Count recorded FIT timer stops paired with restarts, clipped to the sampled interval. A stopped clock and a sample gap can overlap. Do not subtract both. With no timer evidence or an unresolved stop, recorded pause duration is unknown. A gap alone cannot establish that the athlete stopped. The race summary lists completed stops and their combined duration, rounded to the nearest second or shown as less than a second. It omits the pause label when no stop is measured.

### Analysis tab

Open **Analysis** for a past race, or use the recording link in its overview, linked activity details or history. **Recorded** identifies the source. Summary-only and unlinked races explain how to add a timestamped recording. The course and official results remain separate. The tab reads saved data and makes no provider request. The map uses the same optional IGN layers, browser preference and location disclosure as Course.

- Hover, tap or drag on a plot or route. The marker, metric values, chart dots and sample table follow the same recorded point. The slider and arrow keys step through points in their original order, including repeated times and distances. Replay advances by sample order. Switching between distance and elapsed time preserves the selection.
- **Charts** lists elevation, pace, heart rate, cadence, gradient and vertical speed. Unavailable series stay disabled. Missing readings leave breaks. The table shows seven nearby points and the selected coordinates when present. An indoor file can show readings without a map.
- Distance accumulates nonnegative device deltas, falling back to distances between adjacent valid fixes within a continuous run. A missing GPS fix breaks the map line. Independent device distance, elevation and sensor readings remain usable. Unsupported distance is omitted and the total is marked partial. Pace in seconds per kilometre, gradient in percent and vertical speed in metres per hour use changes over the preceding 30 seconds or less. Vertical speed only needs elapsed time and altitude. Gradient also requires 10 metres of continuous distance. Breaks and timer stops reset the calculation window. Heart rate, cadence and elevation are unsmoothed. Display units follow the profile.
- For chart pace only, a window averaging less than 0.1 m/s (3 m in 30 seconds) leaves a gap. This avoids extreme values from tiny movements and scales down for shorter windows. It does not mark a stop or remove distance. If the slowest pace exceeds four times the fastest, **Pace · log scale** gives equal space to equal ratios. The labels and selected point still show actual pace. Raw samples, time, intervals and splits are unchanged.
- Jump to a pause or gap to switch to elapsed time. Stripes indicate gaps and orange shading indicates recorded pauses. A timer stop and an overlapping sample gap share one pause shortcut. Neither is subtracted from elapsed time.

Use **Compare** in Analysis to [compare with another race](race-comparisons.md). The interval control inside the chart still compares two selections on the current recording.

### Recorded splits

Choose [Recorded splits](race-splits.md) to highlight a measured distance or terrain section. Version 2 of the chart projection rejects extreme GPS jumps and filters isolated elevation spikes. Previous links are stale and saved lesson text remains readable. Use the current stamp to request new intervals.

### Interval calculations

Drag horizontally across a chart, or move the cursor and use **Set start** and **Set end** on the same axis. The slider supports Home, End and arrow keys. The charts and available GPS track highlight the current section. Choose **Compare** to hold section A while choosing B. **Interval link** opens a single section. Opening a stale or invalid link leaves the recording visible with a warning. A link contains a version, race, recording revision, opaque source key and bounds. It grants no access. There is no stored selection.

- The interval calculator uses full validated measurements. Plot thinning has no effect on totals. Bounds use elapsed seconds from the first point or cumulative metres. Clip continuous edges by linear fraction. A stationary stretch belongs to the interval starting at its distance, including terminal stops in the last interval. Distance endpoints within a gap or recorded pause are invalid. The owner can select elapsed time instead. The agent receives an `invalid_interval` error.
- Recorded stops take precedence. Without timer evidence, detect runs of at least ten seconds of unchanged measured distance before clipping to the bounds. Zero time never contributes sensor weight. Exclude unsupported spans and report their seconds separately after removing overlapping timer stops. Report complete moving and stopped time only where known. For a continuous trace, elapsed equals moving plus stopped. A missing fix or missing clock never establishes a stop.
- Accumulate measured distance and positive and negative altitude differences on continuous edges. Pace uses covered elapsed seconds per kilometre, excluding timer stops, gaps and displacement between identical timestamps. A distance selection counts time without measured distance as excluded. A time selection can still use independent altitude and sensor readings during that span. Time-weight heart rate and cadence by integrating linear edges with readings at both ends. Exclude dropouts. Return coverage rounded to milliseconds. Omit a mean when this coverage is below 30 seconds or there are fewer than three supported edges. Return SI distances in metres, seconds, bpm and recorded cycles per minute. Round statistics to three decimals, then format for display in profile units.
- The [shared calculator](../../plugins/race-analysis/interval-stats.ts) accepts the same series for the authenticated chart and server-side interval queries. The owner browser receives a relative timeline, including coordinates for the local map. Agent queries return aggregates only.

### Agent Workspace

For “Did my watch record heart rate for this race?”, use [the recording command](../ai-agents.md#check-a-race-recording). The read requires a private instance with Race analysis, activity history, `raceHistory.read` and `raceHistory.raceAnalysis.read`. The selection and dates must cover the race and the recording. Linked manual workouts also require training history. `raceHistory.raceSensors.read` independently controls whether heart rate and cadence series names, units and counts are returned. Both options follow [Full coaching defaults](../decisions/050-full-coaching-defaults.md). Review the selections, dates and expiry at approval, on the receipt and in Connected agents. Existing grants and narrower presets gain no permissions.

The query accepts one race ID. Its bounded result includes recording revision, source, provenance, status, processing version, timing basis and per-series coverage when available. Sensor fields are omitted without their grant. No samples, coordinates, absolute times, filenames, account keys or credentials are returned. These controls cover the new analysis read. Existing activity summaries and official result permissions retain their original scope.

The [interval command](../ai-agents.md#compare-recorded-intervals) additionally requires `raceAnalysis.intervals`. Optional sensor averages require both `raceSensors.read` and `raceSensors.intervals`. Existing approvals do not acquire either option. Both start enabled for eligible new private Full coaching connections, including profile changes and reset. The server validates the race, dates, grant, recording revision and source key before reading measurements. It accepts one to four intervals, each at least 30 seconds and, for distance requests, at least 100 metres. The response includes relative owner links. Reads cannot store an edit or initiate a download.

A lesson suggestion can attach an `evidence` object containing the exact `stamp` and `interval`. The [existing result workflow](race-results.md) still checks lesson and result proposal access. At most four evidence references from one recording are accepted. Submission, review and application revalidate the evidence. The owner preview shows the interval, units and recording revision. It links to the interval only while Race analysis is enabled. Approval persists the reference on the lesson. Existing planning lesson exports continue to share text only.

For equal measured distances with complete timing, compare changes in moving and stopped seconds to explain the elapsed difference. Identify recorded and detected stops separately. With incomplete timing, report the excluded duration and leave the cause unknown. See the [worked example](../ai-agents.md#compare-recorded-intervals).

The agent may explain available evidence. It cannot request a provider download, enrich a recording, upload a file, change telemetry, save selections, edit the course or change results via this read. Use the existing [reviewed link proposal](race-matching.md#agent-workspace) or [result and lesson workflow](race-results.md) for a separate authorized change. The owner reviews the diff and can reject or explicitly apply it. Stale decisions require a fresh read. History undo rechecks the affected revisions.

## Acceptance scenarios

| Scenario | Expected result |
| --- | --- |
| Synthetic FIT with a 90-second stop, stationary distance and sensor dropout | 210 elapsed seconds include 90 recorded pause seconds. Five heart rate readings survive across six timestamps. |
| FIT without position, untimed GPX or summary only | The FIT retains valid measurements. The GPX has a map only. A summary supplies no samples. |
| Reimport a stored provider route with an unordered clock | Keep the map without a measured timeline or a provider download. Reject the same file as a new upload. |
| Timed FIT with stationary or 50 m GPS geometry | Save measurements and pause evidence without a route. Keep the 100 m minimum for maps. |
| Owner or agent refreshes the same linked activity | Preserve the separate FIT. Review shows detachment on an unlink or replacement. |
| Legacy Garmin original differs, followed by a matching retry | First attempt preserves the previous version. The retry saves the new data. Undo restores the previous association. |
| Missing grant, expired or revoked token, excluded race or invalid query | Access fails before delivery. No provider request runs. |
| Sensor opt-out and a long recording | The bounded response omits sensor fields and all raw data. |
| New profile, reset, narrower preset or existing grant | Full coaching selects both available grants. Explicit opt-outs and existing narrower access remain effective. |
| Switch axis at a recorded pause | The selected point stays selected. Arrow keys reach the next point at the same distance. |
| A 30-second window advances 0.12 m between running sections | The pace line breaks and resumes. Other measurements continue, the full interval remains measurable and a slow climb still shows its pace. [Chart tests](../../tests/unit/trace-projection.test.ts) and [browser scenario](../../tests/e2e/race-matching.spec.ts) |
| Missing position or sensor reading | No straight line bridges disconnected GPS fixes. Available measurements remain readable. |
| GPS dropout during a continuous watch recording | The chart and agent keep the full device distance, elevation changes, moving time and sensor coverage. |
| Disabled Race analysis with a saved proposal | The owner can read the interval and revision without a link to an unavailable page. |
| Scoped interval comparison with hidden sensors | The response matches the owner calculation and omits sensors. An explicit sensor request is denied. |
| Standalone agent compares km 2–5 and 12–15, then proposes a lesson | Of the extra 150 seconds, 60 are moving and 90 are a recorded stop. A separate 90-second gap has unknown movement. The owner can inspect the same section before and after approval. |
| Recording replaced after a lesson suggestion | The selection link reports stale evidence and the proposal cannot be applied. |
| Undo after replacement or a later review edit | Undo leaves the replacement recording intact. A later review edit blocks undo and preserves the edited lesson. |
| New owner chart read with existing agent grant | Only the owner receives chart points. Agent reads still return coverage. |

## Observed implementation

The [decoder](../../plugins/race-analysis/parse.ts) and [normalizer](../../plugins/race-analysis/recording-data.ts) feed the [Activity Records store](../../plugins/activity-records/race-recordings.ts). The [coverage projection](../../plugins/race-analysis/recording-coverage.ts) reads metadata only. Agent Bridge checks grant liveness before and after the read. The [owner view](../../plugins/race-analysis/match-dialog.tsx) retries failed reads and discards results for a replaced link.

The session-gated `recording-traces` operation uses the same selected link and a [chart projection](../../plugins/race-analysis/trace-projection.ts) with relative time, coordinates and available readings. No raw file, UTC timestamp, sensor stream identifier or original timer message is returned. The [Analysis tab](../../plugins/race-analysis/recording-analysis.tsx) discards stale reads. The [projection tests](../../tests/unit/trace-projection.test.ts) and [interval tests](../../tests/unit/race-intervals.test.ts) cover stationary distance, sensor loss and gaps.

## Contracts and constraints

See [public schemas](../../packages/contracts/src/race-recording.ts), [generated reference](../reference/contracts.json), [storage decision](../decisions/060-race-recording-data.md) and [upgrade](../development.md#race-recording-upgrade). Files are limited to 10 MiB, 100,000 samples and 100,000 timer events. The FIT decoder limits total messages to 300,000. The separate compressed recording store allows 16 MiB per payload and 512 MiB total. Existing race asset limits apply to the map. Retained versions support undo. Removing a link does not purge the underlying data.

## Verification and release details

Run `pnpm db:migrate` to refresh the composition and apply Activity Records migration 009 if pending. Rebuild and restart web and worker together, then refresh the standalone agent.

See the [implementation record](../plans/race-recording-data.md), [parser tests](../../tests/unit/race-recording.test.ts), [transaction tests](../../tests/integration/race-matching.test.ts), [permission tests](../../tests/unit/coaching-access.test.ts), [recording controls](../../tests/e2e/race-matching.spec.ts) and [standalone agent to saved lesson](../../tests/e2e/race-interval-coaching.spec.ts). Verification uses synthetic files and simulated provider responses.
