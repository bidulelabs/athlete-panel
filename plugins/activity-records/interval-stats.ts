import type {
  IntervalStats,
  RaceInterval,
  RecordingTraces,
  TracePoint,
} from '@athlete-panel/contracts';

type Series = Pick<RecordingTraces, 'points' | 'pauses'>;
const round = (x: number) => Math.round(x * 1000) / 1000;
const clamp = (x: number) => Math.min(1, Math.max(0, x));

// A stationary stretch belongs to the interval beginning at its distance.
// Include any final stop in the last interval. Never interpolate a time inside a gap.
export function fractions(
  a: TracePoint,
  b: TracePoint,
  { axis, from, to }: RaceInterval,
  total: number,
) {
  const lo = a[axis],
    hi = b[axis];
  if (lo === hi)
    return lo >= from && (lo < to || (lo === total && to === total)) ? ([0, 1] as const) : null;
  if (hi <= from || lo >= to) return null;
  return [clamp((from - lo) / (hi - lo)), clamp((to - lo) / (hi - lo))] as const;
}

export function sensorIntegral() {
  let integral = 0,
    seconds = 0,
    segments = 0;
  return {
    add(a: number | null, b: number | null, left: number, right: number, dt: number) {
      if (a === null || b === null || dt <= 0) return;
      // Integrate the linear edge, including fractional interval boundaries.
      integral += (a + ((b - a) * (left + right)) / 2) * dt;
      seconds += dt;
      segments++;
    },
    summary() {
      const coveredSeconds = round(seconds);
      return {
        coveredSeconds,
        mean: coveredSeconds >= 30 && segments >= 3 ? round(integral / seconds) : null,
      };
    },
  };
}

function lowerBound<T>(list: T[], before: (value: T) => boolean) {
  let lo = 0,
    hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (before(list[mid]!)) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function pauseOverlap(pauses: Series['pauses'], start: number) {
  let cursor = lowerBound(pauses, (p) => p.end <= start);
  return (start: number, end: number) => {
    while (pauses[cursor] && pauses[cursor]!.end <= start) cursor++;
    let seconds = 0;
    for (let j = cursor; j < pauses.length && pauses[j]!.start < end; j++) {
      const w = pauses[j]!;
      seconds += Math.max(0, Math.min(end, w.end) - Math.max(start, w.start));
    }
    return seconds;
  };
}

// Detect whole stationary runs before clipping. Never infer a stop from missing distance.
type OnStop = (start: TracePoint, end: TracePoint) => void;
function stationary(points: TracePoint[], onStop?: OnStop) {
  const held = new Set<number>();
  let start = 0;
  for (let i = 1; i <= points.length; i++) {
    const p = points[i],
      previous = points[i - 1]!;
    if (
      p &&
      previous.distanceKnown &&
      p.distanceKnown &&
      !p.breakBefore &&
      p.meters === previous.meters
    )
      continue;
    if (previous.seconds - points[start]!.seconds >= 10) {
      onStop?.(points[start]!, previous);
      for (let j = start + 1; j < i; j++) held.add(j);
    }
    start = i;
  }
  return held;
}

// Batch split requests share stationary detection and seek straight to each boundary.
export function intervalCalculator(
  trace: Series,
  timerKnown: boolean,
  includeSensors: boolean,
  onStop?: OnStop,
) {
  const held = timerKnown ? null : stationary(trace.points, onStop);
  return (interval: RaceInterval) =>
    intervalStats(trace, interval, timerKnown, includeSensors, held);
}
export function intervalStats(
  { points, pauses }: Series,
  interval: RaceInterval,
  timerKnown: boolean,
  includeSensors: boolean,
  held?: Set<number> | null,
): IntervalStats | null {
  const { axis, from, to } = interval;
  const total = points.at(-1)?.[axis] ?? 0;
  if (from < 0 || to <= from || to > total || !Number.isFinite(from + to)) return null;
  const first = Math.max(
    1,
    lowerBound(points, (p) => p[axis] < from),
  );
  const overlap = pauseOverlap(pauses, points[first - 1]!.seconds);
  const detected = timerKnown ? null : (held ?? stationary(points));
  const hr = sensorIntegral(),
    cadence = sensorIntegral();
  let elapsed = 0,
    paused = 0,
    detectedTime = 0,
    excluded = 0,
    gaps = 0,
    distance = 0,
    up = 0,
    down = 0,
    elevationTime = 0,
    paceDistance = 0,
    paceTime = 0;
  let hasDistance = false,
    hasElevation = false,
    unknownMotion = false;
  for (let i = first; i < points.length; i++) {
    if (points[i - 1]![axis] > to) break;
    const a = points[i - 1]!,
      b = points[i]!;
    const part = fractions(a, b, interval, total);
    if (!part) continue;
    const [left, right] = part;
    const dt = b.seconds - a.seconds;
    const seconds = (right - left) * dt;
    elapsed += seconds;
    const stopped = overlap(a.seconds + dt * left, a.seconds + dt * right);
    paused += stopped;
    if (b.breakBefore || stopped > 0) {
      if (axis === 'meters' && (left > 0 || right < 1)) return null;
      const missing = Math.max(0, seconds - stopped);
      if (missing > 1e-6 || b.breakBefore === 'gap' || b.breakBefore === 'reset') gaps++;
      excluded += missing;
      continue;
    }
    // A distance selection cannot locate these readings. Keep their elapsed
    // time, but only time-axis selections can use the independent signals.
    if (axis === 'meters' && !b.distanceKnown) {
      if (i === first || a.distanceKnown || a.breakBefore) gaps++;
      excluded += seconds;
      unknownMotion = true;
      continue;
    }
    if (detected?.has(i)) detectedTime += seconds;
    if (b.distanceKnown) {
      const meters = (right - left) * (b.meters - a.meters);
      distance += meters;
      // Duplicate clocks still locate the next cut, but cannot support pace.
      if (dt > 0) {
        paceTime += seconds;
        paceDistance += meters;
      } else if (meters > 0) unknownMotion = true;
      hasDistance = true;
    } else if (!timerKnown) unknownMotion = true;
    if (a.elevation !== null && b.elevation !== null) {
      const delta = (right - left) * (b.elevation - a.elevation);
      if (delta > 0) up += delta;
      else down -= delta;
      hasElevation = true;
      elevationTime += seconds;
    }
    if (includeSensors) {
      hr.add(a.heartRate, b.heartRate, left, right, seconds);
      cadence.add(a.cadence, b.cadence, left, right, seconds);
    }
  }
  const stopped = timerKnown ? paused : detectedTime;
  const complete = !gaps && !unknownMotion;
  return {
    elapsedSeconds: round(elapsed),
    movingSeconds: complete ? round(Math.max(0, elapsed - stopped)) : null,
    stoppedSeconds: complete ? round(stopped) : null,
    recordedPauseSeconds: timerKnown ? round(paused) : null,
    detectedPauseSeconds:
      !timerKnown && !unknownMotion && paceTime > 0 ? round(detectedTime) : null,
    gaps,
    excludedSeconds: round(excluded),
    distanceMeters: hasDistance ? round(distance) : null,
    ascentMeters: hasElevation ? round(up) : null,
    descentMeters: hasElevation ? round(down) : null,
    elevationCoverageSeconds: round(elevationTime),
    paceSecondsPerKm: paceDistance > 0 ? round((paceTime * 1000) / paceDistance) : null,
    ...(includeSensors && {
      sensors: { heartRateBpm: hr.summary(), cadenceCyclesPerMinute: cadence.summary() },
    }),
  };
}
