import type { ActivityGpsPoint, HeartReading } from '@athlete-panel/contracts';
import { groundDistance } from './track-elevation';

// One measurement represents time up to the next reliable reading. A conflict
// at the same instant invalidates both adjacent spans, just like a dropout.
export function* heartRateIntervals(readings: readonly HeartReading[]) {
  const values = new Map<number, number | null>();
  for (const { elapsedSeconds, bpm } of readings) {
    const previous = values.get(elapsedSeconds);
    values.set(elapsedSeconds, previous === undefined || previous === bpm ? bpm : null);
  }
  const timeline = [...values].sort(([a], [b]) => a - b);
  for (const [index, [from, bpm]] of timeline.entries()) {
    const next = timeline[index + 1];
    if (bpm !== null && next && next[1] !== null && next[0] - from <= 30)
      yield { from, to: next[0], bpm };
  }
}

export function routeGap(segment: boolean, seconds: number, meters: number) {
  return segment || seconds <= 0 || seconds > 15 || meters > 150;
}

// The caller must first verify a single whole-second sensor stream. Preserve
// separate UUIDs, including equal values, when calculating the arithmetic mean.
export function meanHeartReadings(readings: readonly HeartReading[]) {
  const sums = new Map<number, { sum: number; count: number }>();
  for (const { elapsedSeconds, bpm } of readings) {
    if (bpm === null) continue;
    const value = sums.get(elapsedSeconds) ?? { sum: 0, count: 0 };
    value.sum += bpm;
    value.count++;
    sums.set(elapsedSeconds, value);
  }
  return Array.from(sums, ([elapsedSeconds, { sum, count }]) => ({
    elapsedSeconds,
    bpm: sum / count,
  }));
}

function routeLegs(points: ActivityGpsPoint[]) {
  const legs: { from: number; to: number; meters: number }[] = [];
  let previous: ActivityGpsPoint | undefined;
  for (let i = 0; i < points.length;) {
    const point = points[i++]!;
    const to = point.elapsedSeconds;
    // A genuine clock reversal could count the same seconds twice.
    if (to === null || (i > 1 && to < points[i - 2]!.elapsedSeconds!)) return [];
    let ambiguous = false;
    while (i < points.length && points[i]!.elapsedSeconds === to) {
      const other = points[i++]!;
      if (
        other.newSegment ||
        other.latitude !== point.latitude ||
        other.longitude !== point.longitude
      )
        ambiguous = true;
    }
    // Break both sides of a disputed fix. Never bridge the missing position.
    if (ambiguous) {
      previous = undefined;
      continue;
    }
    if (previous && previous.elapsedSeconds !== null) {
      const from = previous.elapsedSeconds;
      const meters = groundDistance(previous, point);
      if (!routeGap(point.newSegment, to - from, meters)) legs.push({ from, to, meters });
    }
    previous = point;
  }
  return legs;
}

export function sampleSummary(
  window: { from: number; to: number },
  readings?: HeartReading[],
  points?: ActivityGpsPoint[],
  secondMeans?: ReturnType<typeof meanHeartReadings>,
) {
  const heart = readings && [...heartRateIntervals(secondMeans ?? readings)];
  const legs = points && routeLegs(points);
  function interval(from: number, to: number) {
    const overlap = (span: { from: number; to: number }) =>
      Math.max(0, Math.min(to, span.to) - Math.max(from, span.from));
    let hrSeconds = 0,
      weighted = 0,
      gpsSeconds = 0,
      distance = 0;
    for (const span of heart ?? []) {
      const dt = overlap(span);
      hrSeconds += dt;
      weighted += dt * span.bpm;
    }
    for (const leg of legs ?? []) {
      const dt = overlap(leg);
      gpsSeconds += dt;
      distance += (leg.meters * dt) / (leg.to - leg.from);
    }
    const observed = secondMeans?.filter((r) => r.elapsedSeconds >= from && r.elapsedSeconds < to);
    return {
      from,
      to,
      ...(heart && {
        heartRate: {
          coveredSeconds: hrSeconds,
          ...(observed && {
            observedSeconds: observed.length,
            observedAverageBpm: observed.length
              ? observed.reduce((sum, r) => sum + r.bpm, 0) / observed.length
              : null,
          }),
          averageBpm: hrSeconds ? weighted / hrSeconds : null,
        },
      }),
      ...(legs && {
        gps: { coveredSeconds: gpsSeconds, distanceMeters: gpsSeconds ? distance : null },
      }),
    };
  }
  const { from, to } = window;
  const mid = (from + to) / 2;
  const firstHalf = interval(from, mid),
    secondHalf = interval(mid, to);
  const change = (key: 'averageBpm' | 'observedAverageBpm') => {
    const a = firstHalf.heartRate?.[key],
      b = secondHalf.heartRate?.[key];
    return a && b ? ((b - a) * 100) / a : null;
  };
  return {
    whole: interval(from, to),
    ...(secondMeans && { observedHeartRateChangePercent: change('observedAverageBpm') }),
    firstHalf,
    secondHalf,
    ...(heart && { heartRateChangePercent: change('averageBpm') }),
  };
}
