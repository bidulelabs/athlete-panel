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

export function sampleSummary(
  window: { from: number; to: number },
  readings?: HeartReading[],
  points?: ActivityGpsPoint[],
) {
  const heart = readings && [...heartRateIntervals(readings)];
  const legs = points?.flatMap((point, i) => {
    const prev = points[i - 1];
    if (!prev || prev.elapsedSeconds === null || point.elapsedSeconds === null) return [];
    const from = prev.elapsedSeconds,
      to = point.elapsedSeconds;
    const meters = groundDistance(prev, point);
    return routeGap(point.newSegment, to - from, meters) ? [] : [{ from, to, meters }];
  });
  // A backwards clock could count the same seconds twice. Preserve the fixes,
  // but leave distance unknown for this recording.
  const ordered = points?.every(
    (point, i) =>
      i === 0 ||
      (point.elapsedSeconds !== null &&
        points[i - 1]!.elapsedSeconds !== null &&
        point.elapsedSeconds > points[i - 1]!.elapsedSeconds!),
  );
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
    if (ordered)
      for (const leg of legs ?? []) {
        const dt = overlap(leg);
        gpsSeconds += dt;
        distance += (leg.meters * dt) / (leg.to - leg.from);
      }
    return {
      from,
      to,
      ...(heart && {
        heartRate: {
          coveredSeconds: hrSeconds,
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
  const a = firstHalf.heartRate?.averageBpm,
    b = secondHalf.heartRate?.averageBpm;
  return {
    whole: interval(from, to),
    firstHalf,
    secondHalf,
    ...(heart && { heartRateChangePercent: a && b ? ((b - a) * 100) / a : null }),
  };
}
