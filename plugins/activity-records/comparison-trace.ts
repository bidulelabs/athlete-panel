import type {
  ActivityComparison,
  ResolvedActivityAttempts,
  ActivityComparisonOption,
  ActivityInterval,
  ComparisonSensor,
  RaceInterval,
  TracePoint,
} from '@athlete-panel/contracts';
import { routeGap } from './sample-intervals';
import { groundDistance } from './track-elevation';
import type { TimedFix } from './track-points';
import { intervalCalculator, fractions, sensorIntegral } from './interval-stats';
import type { readComparisonGrid } from './power-repository';

type Grid = NonNullable<Awaited<ReturnType<typeof readComparisonGrid>>>;
export type RecordingInput = {
  option: ActivityComparisonOption;
  start: number;
  device: string | null;
  grid: Grid | null;
  fixes: TimedFix[];
  metered: boolean;
  protocol?: ResolvedActivityAttempts['measurements'][number];
};
function point(seconds: number, meters: number, known: boolean): TracePoint {
  return {
    seconds,
    meters,
    distanceKnown: known,
    position: null,
    elevation: null,
    pace: null,
    heartRate: null,
    cadence: null,
    gradient: null,
    vertical: null,
    breakBefore: null,
  };
}
// A timed GPX is usable independently of the drawing grid. Never span
// disconnected segments, non-monotone clocks or long jumps.
function timedRoute(fixes: TimedFix[]) {
  const first = fixes[0]?.time;
  if (first == null || fixes.length > 100000) return [];
  const points: TracePoint[] = [];
  let meters = 0;
  for (const [i, p] of fixes.entries()) {
    const prev = fixes[i - 1];
    if (p.time === null || (prev && p.time <= prev.time!)) return [];
    const edge = prev ? groundDistance(prev, p) : 0;
    const gap = prev && routeGap(p.newSegment, (p.time - prev.time!) / 1000, edge);
    if (!gap) meters += edge;
    const row = point((p.time - first) / 1000, meters, !gap);
    row.elevation = p.elevationMeters;
    row.position = [p.latitude, p.longitude];
    if (gap) row.breakBefore = 'gap';
    points.push(row);
  }
  return points;
}
function gridPoints(grid: Grid) {
  const points: TracePoint[] = [];
  let meters = 0;
  const offset = grid.distanceMeters?.[0] ?? 0;
  for (let i = 0; i < grid.count; i++) {
    const raw = grid.distanceMeters?.[i];
    const distance = raw == null ? null : raw - offset;
    const reset = distance !== null && distance < meters;
    if (distance !== null && !reset) meters = distance;
    const p = point(i * grid.sampleSeconds, meters, distance !== null && !reset);
    p.elevation = grid.elevationMeters?.[i] ?? null;
    p.cadence = grid.cadenceRpm?.[i] ?? null;
    p.heartRate = grid.heartRateBpm?.[i] ?? null;
    if (reset) p.breakBefore = 'reset';
    else if ((distance === null && grid.distanceMeters) || points[i - 1]?.breakBefore === 'reset')
      p.breakBefore = 'gap';
    points.push(p);
  }
  return points;
}

// Locate route fixes on the recording clock, never by ordinal or percentage of ride.
function located(points: TracePoint[], route: TracePoint[], offset: number) {
  let i = 0;
  return route.map((p) => {
    const t = p.seconds + offset;
    while (points[i + 1] && points[i + 1]!.seconds < t) i++;
    const a = points[i],
      b = points[i + 1];
    if (!a || !b || t < a.seconds || !b.distanceKnown || !a.distanceKnown || b.breakBefore)
      return { ...p, position: null, distanceKnown: false };
    return {
      ...p,
      meters: a.meters + ((b.meters - a.meters) * (t - a.seconds)) / (b.seconds - a.seconds),
    };
  });
}
function power(grid: Grid, points: TracePoint[], bounds: RaceInterval) {
  const integral = sensorIntegral();
  let missing = false;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!,
      b = points[i]!;
    const part = fractions(a, b, bounds, points.at(-1)![bounds.axis]);
    if (!part || b.breakBefore) continue;
    const [left, right] = part;
    const watts = grid.watts![i - 1]!;
    if (watts <= 0 || !Number.isFinite(watts)) {
      missing = true;
      continue;
    }
    integral.add(watts, watts, left, right, (right - left) * grid.sampleSeconds);
  }
  const summary = integral.summary();
  return missing ? { ...summary, mean: null } : summary;
}

export function measureRecording(
  input: RecordingInput,
  bounds: RaceInterval,
  sensors: ComparisonSensor[],
  plotBounds?: RaceInterval,
) {
  const { grid, option, fixes, start } = input;
  const route = timedRoute(fixes);
  const points = grid ? gridPoints(grid) : route;
  // A legacy timer cannot establish an elapsed clock. A timed route can.
  const elapsed = option.elapsedSeconds ?? route.at(-1)?.seconds;
  // A power value covers its whole bucket. Only extend a time selection
  // when the summary confirms the endpoint. Never extend the measured route.
  if (
    grid &&
    bounds.axis === 'seconds' &&
    grid.count &&
    elapsed === grid.count * grid.sampleSeconds
  ) {
    points.push(point(elapsed, points.at(-1)!.meters, false));
  }
  const last = points.at(-1);
  const errors: string[] = [];
  const dt = grid?.sampleSeconds ?? null;
  const interval: ActivityInterval = {
    ...option,
    bounds,
    sampleSeconds: dt,
    gradePercent: null,
    stats: null,
    sensors: {},
    exclusions: errors,
  };
  // Check total distance before detecting movement, clipping the selection or
  // sampling the chart. The clock and sensor readings remain independent.
  if (
    last &&
    option.distanceMeters !== null &&
    points.some((p) => p.distanceKnown) &&
    Math.abs(last.meters - option.distanceMeters) > Math.max(10, 0.05 * option.distanceMeters)
  ) {
    interval.distanceExclusion = 'Measured distance conflicts with the summary.';
    if (bounds.axis === 'meters') errors.push(interval.distanceExclusion);
    else for (const point of points) point.distanceKnown = false;
  }
  const stops: NonNullable<ActivityComparison['plot']>['stops'] = [];
  let omittedStops = 0;
  const read = intervalCalculator(
    { points, pauses: [] },
    false,
    sensors.length > 0,
    plotBounds &&
      ((a, b) => {
        const { axis, from, to } = plotBounds;
        const clipped = fractions(a, b, plotBounds, last![axis]);
        if (!clipped) return;
        if (stops.length >= 100) {
          omittedStops++;
          return;
        }
        stops.push({
          sourceId: option.id,
          from: Math.max(a[axis], from) - from,
          to: Math.min(b[axis], to) - from,
          durationSeconds:
            axis === 'seconds'
              ? Math.min(b.seconds, to) - Math.max(a.seconds, from)
              : b.seconds - a.seconds,
        });
      }),
  );
  const routeStart = fixes[0]?.time;
  const offset = ((routeStart ?? start) - start) / 1000;
  const geometry = grid ? located(points, route, offset) : route;
  const measured = { interval, read, geometry, stops, omittedStops };
  // The benchmark service verifies exact elapsed clocks, source quality and
  // whole-recording or lap bounds. Never invent subintervals or stop locations
  // from that evidence. An independent grid can still contradict its summary.
  if (input.protocol) {
    const { value, elapsedSeconds, coverage } = input.protocol;
    interval.protocolCoverage = coverage;
    if (errors.length) return measured;
    if (
      grid &&
      option.elapsedSeconds &&
      (Math.abs(Date.parse(grid.startedAt) - start) > 1000 * grid.sampleSeconds ||
        Math.abs((grid.count - 1) * grid.sampleSeconds - option.elapsedSeconds) >
          grid.sampleSeconds + 0.01)
    ) {
      errors.push('Recording clock conflicts with the summary. Timing excluded.');
      return measured;
    }
    interval.stats = {
      elapsedSeconds,
      movingSeconds: null,
      stoppedSeconds: null,
      recordedPauseSeconds: null,
      detectedPauseSeconds: null,
      excludedSeconds: 0,
      gaps: 0,
      distanceMeters: bounds.axis === 'meters' ? bounds.to - bounds.from : null,
      ascentMeters: null,
      descentMeters: null,
      elevationCoverageSeconds: 0,
      paceSecondsPerKm: null,
    };
    if (sensors.includes('power'))
      interval.sensors.power = { mean: value, coveredSeconds: elapsedSeconds };
    return measured;
  }
  if (!last || points.length < 2) {
    errors.push('No continuous stored recording. Summary only.');
    return measured;
  }
  if (
    (grid && Math.abs(new Date(grid.startedAt).getTime() - start) > 1000 * (dt ?? 1)) ||
    (!grid && Math.abs(offset) > 2) ||
    elapsed === undefined ||
    (option.durationSeconds !== null && option.durationSeconds > elapsed + (dt ?? 1) + 0.01) ||
    Math.abs(last.seconds - elapsed) > (dt ?? 1) + 0.01
  ) {
    errors.push('Recording clock conflicts with the summary. Timing excluded.');
  }
  if (bounds.axis === 'meters' && !points[0]!.distanceKnown)
    errors.push('Unknown measured distance.');
  if (bounds.axis === 'meters' && points.some((p) => p.breakBefore && p.meters <= bounds.to))
    errors.push('A gap or distance reset prevents locating this interval.');
  const stats = read(bounds);
  if (!stats || stats.elapsedSeconds < 30)
    errors.push('The recording does not cover these bounds for at least 30 seconds.');
  if (!stats || errors.length) return measured;
  const { sensors: readings, ...observed } = stats;
  interval.stats = observed;
  if (bounds.axis === 'seconds' && stats.movingSeconds === null) {
    observed.distanceMeters = null;
    observed.paceSecondsPerKm = null;
  }
  if (stats.gaps || stats.excludedSeconds)
    errors.push('Recording gap. Missing time stays unexplained.');
  if (
    bounds.axis === 'meters' &&
    (stats.distanceMeters === null ||
      Math.abs(stats.distanceMeters - (bounds.to - bounds.from)) > 0.001)
  )
    errors.push('Incomplete distance coverage.');
  if (
    stats.distanceMeters &&
    stats.elevationCoverageSeconds === stats.elapsedSeconds &&
    stats.ascentMeters !== null &&
    stats.descentMeters !== null
  )
    interval.gradePercent = Number(
      ((100 * (stats.ascentMeters - stats.descentMeters)) / stats.distanceMeters).toFixed(3),
    );
  if (readings && sensors.includes('heartRate')) interval.sensors.heartRate = readings.heartRateBpm;
  if (readings && sensors.includes('cadence'))
    interval.sensors.cadence = readings.cadenceCyclesPerMinute;
  if (sensors.includes('power'))
    interval.sensors.power =
      grid?.watts && grid.sampleSeconds === 1 && input.metered
        ? power(grid, points, bounds)
        : { mean: null, coveredSeconds: 0 };
  return measured;
}
