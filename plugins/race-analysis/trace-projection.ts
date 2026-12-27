import type {
  RecordingData,
  RecordingTraces,
  TracePoint,
  RecordingSample,
} from '@athlete-panel/contracts';
import { groundDistance } from '../activity-records/public/shared';
import { timerWindows } from './recording-data';

type Fix = TracePoint['position'];
function fix([, lat, lon]: RecordingSample): Fix {
  return lat === null || lon === null ? null : [lat, lon];
}

function interruption(
  sample: RecordingSample,
  previous: RecordingSample,
  stopped: boolean,
): TracePoint['breakBefore'] {
  if (stopped) return 'pause';
  // A missing GPS fix breaks the map, but the watch can keep recording other series.
  if (sample[7]) return 'gap';
  if (sample[4] !== null && previous[4] !== null && sample[4] < previous[4]) return 'reset';
  return null;
}

// A watch can measure distance even when the map drops out. GPS can only
// supply a distance between adjacent fixes in one uninterrupted segment.
function distanceDelta(sample: RecordingSample, previous: RecordingSample, interrupted: boolean) {
  if (sample[4] !== null && previous[4] !== null && sample[4] >= previous[4])
    return sample[4] - previous[4];
  const a = fix(previous),
    b = fix(sample);
  if (!a || !b || interrupted) return null;
  return groundDistance({ latitude: a[0], longitude: a[1] }, { latitude: b[0], longitude: b[1] });
}

function rates(point: TracePoint, base: TracePoint, altitude: TracePoint, grade: TracePoint) {
  const elapsed = point.seconds - base.seconds;
  const distance = point.meters - base.meters;
  // Below 3 m in 30 s, drift at a stop can dominate the pace chart. Scale
  // the threshold for shorter windows and keep the full distance for splits.
  if (elapsed > 0 && distance >= elapsed * 0.1) point.pace = (elapsed * 1000) / distance;
  if (point.elevation === null) return;
  if (altitude.elevation !== null && point.seconds > altitude.seconds)
    point.vertical =
      (3600 * (point.elevation - altitude.elevation)) / (point.seconds - altitude.seconds);
  if (
    grade.elevation !== null &&
    point.seconds > grade.seconds &&
    point.meters - grade.meters >= 10
  )
    point.gradient = (100 * (point.elevation - grade.elevation)) / (point.meters - grade.meters);
}

// Discard an isolated barometer excursion only on a short continuous edge
// when both neighbours agree. The stored recording is untouched.
function filteredElevation(
  samples: RecordingSample[],
  i: number,
  h: number | null,
  broken: boolean,
) {
  const a = samples[i - 1],
    b = samples[i + 1];
  if (
    broken ||
    !a ||
    !b ||
    h === null ||
    a[3] === null ||
    b[3] === null ||
    b[0] - a[0] > 30000 ||
    Math.abs(a[3] - b[3]) > 2 ||
    Math.abs(h - a[3]) < 10 ||
    Math.abs(h - b[3]) < 10
  )
    return h;
  return (a[3] + b[3]) / 2;
}

export function projectTraces(data: RecordingData | null): Omit<RecordingTraces, 'recording'> {
  const points: TracePoint[] = [];
  if (!data?.samples.length) return { points, pauses: [], partialDistance: false };
  const { samples, timers } = data;
  const first = samples[0]![0];
  const pauses = timerWindows(timers, first, samples.at(-1)![0]) ?? [];
  let meters = 0,
    partialDistance = false,
    pause = 0;
  for (const [i, sample] of samples.entries()) {
    const [time, , , elevation, , heartRate, cadence] = sample;
    const seconds = (time - first) / 1000;
    const previous = samples[i - 1];
    let distanceKnown = false;
    let breakBefore: TracePoint['breakBefore'] = null;
    if (previous) {
      while (pauses[pause] && pauses[pause]!.end <= points[i - 1]!.seconds) pause++;
      const stopped = pause < pauses.length && pauses[pause]!.start < seconds;
      breakBefore = interruption(sample, previous, stopped);
      let delta = distanceDelta(sample, previous, !!breakBefore);
      // Reject impossible GPS-only jumps without discarding valid device distance.
      if (
        delta !== null &&
        (sample[4] === null || previous[4] === null) &&
        delta > 100 &&
        delta > (50 * (time - previous[0])) / 1000
      ) {
        delta = null;
        breakBefore = 'gap';
      }
      if (delta !== null && delta > 10000000 - meters) {
        delta = null;
        breakBefore = 'gap';
      }
      distanceKnown = delta !== null;
      if (delta === null) partialDistance = true;
      else meters += delta;
    }
    const p: TracePoint = {
      seconds,
      meters,
      distanceKnown,
      position: fix(sample),
      elevation,
      heartRate,
      cadence,
      breakBefore,
      pace: null,
      gradient: null,
      vertical: null,
    };
    points.push(p);
  }
  // Resolve both adjoining breaks before filtering. Always compare the raw
  // neighbours, even if a previous elevation has already been smoothed.
  let start = 0,
    distanceStart = 0,
    elevationStart = 0;
  for (const [i, p] of points.entries()) {
    const { seconds, elevation } = p;
    if (p.breakBefore) start = i;
    if (!p.distanceKnown) distanceStart = i;
    p.elevation = filteredElevation(
      samples,
      i,
      elevation,
      !!p.breakBefore || !!points[i + 1]?.breakBefore,
    );
    // Intersect independent distance and elevation windows only for gradient.
    while (start < i && seconds - points[start]!.seconds > 30) start++;
    distanceStart = Math.max(start, distanceStart);
    elevationStart =
      elevation === null || points[i - 1]?.elevation === null ? i : Math.max(elevationStart, start);
    rates(
      p,
      points[distanceStart]!,
      points[elevationStart]!,
      points[Math.max(distanceStart, elevationStart)]!,
    );
  }
  return { points, pauses, partialDistance };
}
