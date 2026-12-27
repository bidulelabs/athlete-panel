import {
  benchmarkResultsSchema,
  type Benchmark,
  type Workout,
  type BenchmarkAttempt,
  type BenchmarkDefinition,
  type BenchmarkProtocol,
} from '@athlete-panel/contracts';
import { comparisonChange, comparisonImproved } from './comparison-change';

function durationLabel(seconds: number) {
  return seconds % 60 === 0
    ? seconds / 60 + ' min'
    : Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
export function powerExclusion(seconds: number | null, watts: number | null, required: number) {
  if (seconds === null) return 'Missing elapsed time';
  if (seconds < required) {
    const gap = Math.ceil(required - seconds);
    return (
      String(Math.floor(gap / 60)).padStart(2, '0') +
      ':' +
      String(gap % 60).padStart(2, '0') +
      ' short of ' +
      durationLabel(required)
    );
  }
  if (seconds !== required) return 'Select an exact ' + durationLabel(required) + ' effort';
  return watts === null ? 'Missing measured power' : null;
}
export function protocolLabel(p: BenchmarkProtocol) {
  switch (p.metric) {
    case 'averagePower':
      return durationLabel(p.durationSeconds) + ' average power';
    case 'climbTime':
      return p.distanceMeters + ' m climb · elapsed time';
    case 'firstSet':
      return p.target.name.slice(0, 160) + ' · first set · ' + p.loadKg + ' kg';
  }
}

// Only ever supply observations selected inside the caller's authorization boundary.
export function benchmarkResults(b: BenchmarkDefinition, observations: BenchmarkAttempt[]) {
  const p = b.protocols.at(-1)!;
  const seen = new Set<string>();
  const attempts = [...observations]
    .reverse()
    .sort((a, b) => b.date.localeCompare(a.date))
    .map((a) => {
      const v = a.ref.protocolVersion;
      if (v !== b.protocols.length)
        return {
          ...a,
          eligible: false,
          exclusion: protocolLabel(b.protocols[v - 1]!) + ' (v' + v + ')',
        };
      if (!a.eligible) return a;
      const key = a.ref.activityId ?? a.ref.workoutId!;
      if (seen.has(key)) return { ...a, eligible: false, exclusion: 'Already counted' };
      seen.add(key);
      return a;
    });
  const [latest, previous] = attempts.filter((a) => a.eligible);
  const change =
    latest && previous
      ? comparisonChange(
          p.metric,
          latest.source,
          p.unit,
          p.timing,
          previous.value,
          latest.value,
          null,
          p.direction === 'lower',
        )
      : null;
  return benchmarkResultsSchema.parse({
    attempts,
    latestId: latest?.ref.attemptId ?? null,
    previousId: previous?.ref.attemptId ?? null,
    change,
    improved: comparisonImproved(change),
  });
}

export function tracksWorkout(b: Benchmark, w: Workout) {
  return b.links.some(
    ({ source }) =>
      source.workoutId === w.id ||
      (source.activityId && source.activityId === w.completion?.activityId),
  );
}
