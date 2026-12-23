# Activity track charts: speed, heart rate and elevation over one recording

## What I want

Opening an activity from Calendar or Activities shows measured totals and heart-rate zone time, but
nothing about the shape of the session. I want to see the recording itself: a speed graph I can read
against the elevation profile, and heart rate on the same time axis instead of only time-in-zone.
A small route map beside it. For rides and runs recorded with a power meter, time in power and in
cadence.

## Mockups

Synthetic data, Athlete Panel tokens, both themes. Source: `docs/design/mockups/activity-charts/mockups.html`.

| | |
| --- | --- |
| **1 — Overlay.** Speed and heart rate share one plot over the elevation backdrop, own axis left and right. A cursor reads every selected series at one instant; a brush selects a range and the measurements above follow it. | `1-overlay-light.png` · `1-overlay-dark.png` |
| **2 — Lanes.** One plot per metric with its own scale, elevation repeated faintly behind each lane, one shared cursor. A sensor dropout is a break in the line plus a hatched band, never a zero. Lap table below. | `2-lanes-light.png` · `2-lanes-dark.png` |
| **3 — Zone analysis, Power and Cadence only.** Zone bars with recorded durations and a distribution histogram. Heart-rate zones keep their existing place in the popup. Includes the state for an activity with no power stream. | `3-zones-light.png` · `3-zones-dark.png` |
| **4 — Route map and phone.** Map beside the chart, cursor moves the dot on the route, selected range frames its stretch. Phone shows one lane at a time with the readout pinned under the plot. | `4-map-light.png` · `4-map-dark.png` |

Mockups 1 and 2 are alternatives, not two features. Mockup 2 is closer to the device UIs and stays
readable with four or five series; mockup 1 is denser and better for the "speed against the climb"
reading, but two metrics is its practical limit.

## What is missing today

The recordings do not carry the data these charts need.

- `activity_records.routes` stores one GPX per activity: position, elevation, time. That is enough for
  the map, the elevation profile and a derived speed, and nothing else.
- `activity_records.trainer_rides.heart_samples` is the only sample stream in the schema, and it exists
  only for Trainer rides (read through the `ride-cardio` operation).
- Heart rate elsewhere is time-in-zone, supplied by the provider or computed from Apple readings. There
  is no per-second heart rate, power or cadence for a Garmin, Apple Health or iGPSPORT activity.

So the first part of the work is storing streams, not drawing them. The sources are reachable:

- **iGPSPORT** — cheapest. `plugins/igpsport/fit.ts` already walks `recordMesgs` and keeps `positionLat`,
  `positionLong`, `enhancedAltitude` and `timestamp`; heart rate, power and cadence sit in the same
  records and are dropped on the floor.
- **Garmin** — `plugins/garmin/route.ts` already extracts the original `.fit` from the Personal API
  archive, so the same parser applies.
- **Apple Health** — routes and heart-rate readings are already imported (`plugins/apple-health/route-data.ts`);
  no power or cadence.

A new migration and a size policy are needed: 1 Hz over a long day is ~36 000 points per activity, so
streams should be thinned at import (the FIT parser already thins, and `smoothTrackElevation` already
resamples every 25 m).

## What already exists and should be reused

No mapping library and no third-party account are needed:

- `plugins/race-analysis/base-map.ts` + `base-map-view.tsx` compose IGN WMTS tiles by hand, with
  attribution, an opt-in switch, relief shading and a no-coverage state. **IGN only covers France** — the
  fallback of drawing the route with no tiles under it is already written.
- `plugins/race-analysis/course-profile-figure.tsx` and `course-cursor.tsx` are a plain-SVG elevation
  profile with a cursor and distance/elevation ticks.
- `plugins/charts/chart-figure.tsx` is the existing chart shell.

Whatever is shared between a race course and an activity recording should move to a shared module rather
than be copied.

## Where it lives

Feature code belongs in a plugin (`AGENTS.md`), so "part of the base app" means a plugin enabled by
default in `instance/composition.json`, not code in the host. **Activity Records** is the natural owner:
it already owns the activity detail popup, the `routes` table, the trainer samples and the `ride-cardio`
operation. Zone bounds come from the athlete profile, as the Apple Health zone charts already do.

## Proposed scope

1. **Streams at import.** New store and contract for per-sample series (time, distance, speed, heart
   rate, elevation, power, cadence, lap index), filled from the iGPSPORT FIT first, then Garmin's FIT,
   then Apple Health for what it supplies. Thinned at import; missing is missing, never zero.
2. **Track analysis** in the activity detail: series selection, time/distance axis, cursor readout,
   range selection, lap table. Desktop and phone, both themes.
3. **Route map** beside the chart, reusing the race base map, with the chart cursor linked to the route.
4. **Zone analysis** with a **Power** tab and a **Cadence** tab, shown only when those streams exist.

## Decisions needed

- Mockup 1 or mockup 2? (My preference: 2, with elevation behind each lane.)
- Which provider first? iGPSPORT is the least work because the FIT is already parsed here.
- Store the thinned stream only, or keep the original file so a later version can re-derive more?
- Is France-only map coverage acceptable, with the route drawn alone elsewhere?

## Out of scope

Power curves, normalized power, TSS, interval detection, segment matching, comparing two activities.

## Documentation

New feature spec from `docs/templates/Feature-Template.md`, a changelog entry under Unreleased, and
architecture/ADR updates if the stream store changes ownership between plugins.
