import type { ActivityComparisonQuery, ActivityComparisonOption } from '@athlete-panel/contracts';
import type { RecordingInput } from '../../plugins/activity-records/comparison-trace';

export function climb(
  i: number,
  date = '2025-03-' + (10 + i),
  id = '00000000-0000-4000-8000-00000000535' + i,
): RecordingInput {
  const stop = i === 0 ? 20 : 0;
  const durationSeconds = [600, 570, 590][i]!;
  const moving = durationSeconds - stop;
  const start = Date.parse(date + 'T09:00:00Z');
  const option: ActivityComparisonOption = {
    id,
    date,
    durationSeconds,
    distanceMeters: 2000,
    provider: 'igpsport',
    sport: 'cycling',
    revision: String(i + 1).repeat(64),
    recorded: true,
  };
  const samples = Array.from({ length: durationSeconds + 1 }, (_, t) => t);
  const distanceMeters = samples.map(
    (t) => (2000 * (t - Math.min(stop, Math.max(0, t - moving / 2)))) / moving,
  );
  return {
    start,
    device: 'Synthetic meter',
    option,
    metered: true,
    grid: {
      startedAt: new Date(start).toISOString(),
      count: samples.length,
      sampleSeconds: 1,
      watts: samples.map(() => 190 + i * 5),
      // This fixture's meter read every sample: no gaps to tell apart from zeroes.
      recorded: samples.map(() => true),
      distanceMeters,
      heartRateBpm: samples.map((t) => (t < 5 ? null : 145)),
      cadenceRpm: samples.map(() => 80),
      speedMps: null,
      lapIndex: null,
      elevationMeters: distanceMeters.map((d) => 100 + d * 0.054),
    },
    fixes: distanceMeters.map((d, t) => ({
      time: start + 1000 * t,
      latitude: 45 + d / 111195,
      longitude: 6,
      elevationMeters: 100 + d * 0.054,
      newSegment: t === 0,
    })),
  };
}
export function climbQuery(rows: ActivityComparisonOption[]): ActivityComparisonQuery {
  return {
    version: 1,
    sport: 'cycling',
    baselineId: rows[0]!.id,
    metric: 'elapsed',
    direction: 'lower',
    method: 'confirmed section',
    length: 2000,
    sources: rows.map(({ id, revision }) => ({ id, revision, from: 0 })),
    sensors: ['power', 'heartRate', 'cadence'],
  };
}
