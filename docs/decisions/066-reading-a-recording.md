# ADR 066: A recording is read on a drawing grid, with its figures measured off the whole

## Record

Status: accepted
Recorded on: 2026-12-23
Status basis: Owner instruction to implement [issue 486](https://github.com/bidulelabs/athlete-panel/issues/486) in full, in one pull request, after the ingest of [ADR 065](065-recorded-activity-streams.md) had landed on the same branch.
Related decisions: [ADR 062](062-recorded-power-streams.md), [ADR 065](065-recorded-activity-streams.md)
Related feature: [Activity track charts](../features/activity-track-charts.md)

## Context

[ADR 065](065-recorded-activity-streams.md) widened the stored recording to every series a head
unit writes. Reading it in the activity detail raised a question the store did not: a row may
hold forty thousand samples across six series, and a chart in a dialog is about a thousand
pixels wide. Sending the row as it stands is megabytes of JSON to draw a line that cannot show
a tenth of it, and it puts the thinning, the averaging and the zone arithmetic in the browser,
where none of it can be tested without one.

Three further questions came with it. Elevation is needed on the sample grid, to read a climb
against the speed and the heart rate at the same instant, and the stored route carries it only
on points of its own. The route itself has to be drawn beside the chart, and the race analysis
already draws one with an opt-in base map behind it. And a reader needs the average of what
they have selected, not only of the whole ride.

## Decision and rationale

**The server reads the row and hands back one laid-out track.** Every series arrives on a single
grid of at most 1500 points, so one cursor index addresses the speed, the heart rate, the
elevation and the position at one instant. The route is thinned to at most 1200 points and
carries the distance each sits at, which is what places a dot on it.

**The figures beside a line are measured over the whole recording, never over the drawn points.**
Average, minimum, maximum, time recorded and time in dropout all come from the stored samples.
Thinning averages a spike away; a maximum that moved with the drawing would be a lie that
changes when the window is resized.

**A selected range is measured off the drawn points, and says so.** Re-reading the row on every
drag would be a request per pixel. The figures are labelled as following the selection, and a
selection narrower than a drawn point cannot be made, so the reader is never shown a precision
that is not there.

**Elevation joins the stored series.** A barometric altimeter is a sensor like the others, and a
FIT record already carries it. It arrives in migration 011 rather than in 010 because 010 had
already been applied where this branch was tried, and a migration that has run is not rewritten.
Positions stay in `activity_records.routes`: this row still holds none.

**The base map moves down beside the stored routes.** `projectRoute`, the tile arithmetic, the
IGN layer definitions and — most of all — the opt-in control with its privacy wording now live
in Activity Records and are re-exported from Race Analysis, which already depends on it. One
sentence tells the athlete what a tile request discloses, in one place.

**Zone bounds come from the athlete profile.** Power zones are `powerBounds` applied to the
profile's FTP; a ride with watts and no FTP keeps its Power tab and says what is missing.

## Consequences

- A track read is a single bounded response: 1500 points across at most five series, plus the
  route and the zone tables. A twelve-hour ride costs the same as a one-hour one.
- All the arithmetic — thinning, averages, dropout spans, laps, zone seconds, histograms — is
  pure and tested without a browser, in `plugins/activity-records/activity-track.ts` and
  `track-presentation.ts`.
- A reader hovering the chart sees values from the drawn grid, which for a ride over about 25
  minutes is coarser than the recording. The readout is a reading of the chart, not of the row.
- Range figures are approximate to within one drawn point. For a two-hour ride that is about
  five seconds at each end.
- Race Analysis gained a dependency edge it already declared, and lost its own copy of the base
  map. Its figure is unchanged; the CSS class names moved with the component.
- Anyone who applied migration 010 from the unmerged branch gets 011 on top rather than an error.

## Alternatives considered

- **Send the whole row and draw it in the browser.** Rejected: megabytes for a long ride, and it
  moves the averaging and the zone arithmetic somewhere it cannot be tested cheaply.
- **Ask the server for the figures of each selected range.** Rejected: a request per drag, for a
  precision no reader can see, on a chart whose points are already seconds apart.
- **Take elevation from the stored route and resample it onto the sample grid.** Rejected: it ties
  the chart to a route being present and correct, needs the GPX parsed on every read, and a
  route's points are placed by distance, which a stopped rider makes ambiguous.
- **Copy the base map into Activity Records.** Rejected: two copies of a privacy notice is one
  copy too many, and they would drift.
- **Read power zones from the FIT's own zone table.** Rejected: two devices disagree about where
  a zone ends, and the athlete's profile is the one answer this application has.
