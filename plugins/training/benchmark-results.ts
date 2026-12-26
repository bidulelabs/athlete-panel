import {
  benchmarkResultsSchema,
  type BenchmarkAttempt,
  type BenchmarkDefinition,
  type BenchmarkProtocol,
} from '@athlete-panel/contracts';
import { comparisonChange } from './comparison-change';

export function powerExclusion(seconds: number | null, watts: number | null, required: number) {
  if (seconds === null) return 'Missing duration';
  if (seconds < required) {
    const gap = Math.ceil(required - seconds);
    return (
      String(Math.floor(gap / 60)).padStart(2, '0') +
      ':' +
      String(gap % 60).padStart(2, '0') +
      ' short of ' +
      required / 60 +
      ' min'
    );
  }
  if (seconds !== required) return 'Select an exact ' + required / 60 + ' min effort';
  return watts === null ? 'Missing measured power' : null;
}
export function protocolLabel(p: BenchmarkProtocol) {
  switch (p.metric) {
    case 'averagePower':
      return p.durationSeconds / 60 + ' min average power';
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
    .sort((a, b) => b.date.localeCompare(a.date) || b.ref.attemptId.localeCompare(a.ref.attemptId))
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
  return benchmarkResultsSchema.parse({
    attempts,
    latestId: latest?.ref.attemptId ?? null,
    previousId: previous?.ref.attemptId ?? null,
    change:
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
        : null,
  });
}
