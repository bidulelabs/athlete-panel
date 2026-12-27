import type { BenchmarkAttempt, BenchmarkDefinition } from '@athlete-panel/contracts';

export const indoorPower: BenchmarkDefinition = {
  id: 'ade45010-9c5f-44cc-a5bc-c00f88b01321',
  revision: 1,
  name: 'Indoor power',
  sport: 'cycling',
  protocols: [
    {
      metric: 'averagePower',
      unit: 'W',
      timing: 'elapsed',
      direction: 'higher',
      durationSeconds: 1200,
    },
  ],
};
export function powerAttempt(
  index: number,
  value: number,
  durationSeconds = 1200,
): BenchmarkAttempt {
  const id = 'a0cb538a-ab8a-432a-ad90-' + String(index).padStart(12, '0');
  return {
    ref: {
      benchmarkId: indoorPower.id,
      protocolVersion: 1,
      attemptId: id,
      activityId: 'b' + id.slice(1),
      sourceRevision: String(index).padStart(64, '0'),
    },
    date: '2026-12-' + String(index).padStart(2, '0'),
    durationSeconds,
    value,
    unit: 'W',
    source: 'garmin',
    coverage: 'Whole recording',
    ownerPath: '/activities?activity=b' + id.slice(1),
    eligible: durationSeconds === 1200,
    exclusion: durationSeconds === 1200 ? null : 'Short of 20 min',
  };
}
