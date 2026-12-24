import { expect, it } from 'vitest';
import { raceIntervalsQuerySchema, type RecordingSample } from '@athlete-panel/contracts';
import { decodeRecording } from '../../plugins/race-analysis/parse';
import { projectTraces } from '../../plugins/race-analysis/trace-projection';
import { intervalStats } from '../../plugins/race-analysis/interval-stats';
import { seriesPlot } from '../../plugins/race-analysis/trace-display';
import { recordedFit } from '../fixtures/race-recording';

const seconds = (from: number, to: number) => ({ axis: 'seconds' as const, from, to });
const meters = (from: number, to: number) => ({ axis: 'meters' as const, from, to });
const project = (samples: RecordingSample[]) =>
  projectTraces({ format: 'fit', processingVersion: 1, samples, timers: [] });
const point = (t: number, d: number, hr: number | null = 100): RecordingSample => [
  t * 1000,
  null,
  null,
  d / 10,
  d,
  hr,
  null,
  null,
];

it('partitions a recorded stop once at a stationary distance and clips time boundaries', () => {
  const trace = projectTraces(decodeRecording(recordedFit(false)).normalized.data);
  const result = intervalStats(trace, seconds(0, 210), true, true);
  expect(result).toMatchObject({
    elapsedSeconds: 210,
    stoppedSeconds: 90,
    recordedPauseSeconds: 90,
    movingSeconds: 120,
    detectedPauseSeconds: null,
    gaps: 0,
    excludedSeconds: 0,
    distanceMeters: 400,
    ascentMeters: 4,
    descentMeters: 0,
    paceSecondsPerKm: 300,
    sensors: {
      heartRateBpm: { coveredSeconds: 90 },
      cadenceCyclesPerMinute: { coveredSeconds: 120 },
    },
  });
  expect(intervalStats(trace, meters(0, 200), true, false)).toMatchObject({
    elapsedSeconds: 60,
    recordedPauseSeconds: 0,
  });
  expect(intervalStats(trace, meters(200, 400), true, false)).toMatchObject({
    elapsedSeconds: 150,
    recordedPauseSeconds: 90,
  });
  expect(intervalStats(trace, seconds(75, 105), true, false)).toMatchObject({
    elapsedSeconds: 30,
    recordedPauseSeconds: 30,
    movingSeconds: 0,
    paceSecondsPerKm: null,
  });
  expect(intervalStats(trace, seconds(-1, 210), true, false)).toBeNull();
  expect(intervalStats(trace, meters(0, 401), true, false)).toBeNull();
});
it('excludes gaps from time, elevation and pace and never interpolates a distance boundary in one', () => {
  const b = point(120, 500);
  b[7] = 'gap';
  const trace = project([point(0, 0), point(20, 50), b, point(140, 550)]);
  expect(intervalStats(trace, meters(10, 540), false, false)).toMatchObject({
    distanceMeters: 80,
    ascentMeters: 8,
    elapsedSeconds: 132,
    excludedSeconds: 100,
    gaps: 1,
    paceSecondsPerKm: 400,
    stoppedSeconds: null,
    movingSeconds: null,
  });
  expect(intervalStats(trace, meters(100, 510), false, true)).toBeNull();
  expect(intervalStats(trace, seconds(25, 40), false, false)).toMatchObject({
    excludedSeconds: 15,
    detectedPauseSeconds: null,
    distanceMeters: null,
    ascentMeters: null,
  });
});
it('weights irregular measurements by covered time, ignoring duplicate clocks and missing sensors', () => {
  const trace = project([
    point(0, 0),
    point(10, 25),
    point(20, 50, 200),
    point(20, 50, 200),
    point(50, 150, 200),
    point(70, 200, null),
  ]);
  const result = intervalStats(trace, seconds(0, 70), false, true);
  expect(result?.sensors).toEqual({
    heartRateBpm: { mean: 170, coveredSeconds: 50 },
    cadenceCyclesPerMinute: { mean: null, coveredSeconds: 0 },
  });
  expect(intervalStats(trace, seconds(0, 20), false, true)?.sensors?.heartRateBpm.mean).toBeNull();
  expect(intervalStats(trace, seconds(0, 70), false, false)).not.toHaveProperty('sensors');
});
it('keeps continuous watch readings when GPS alone drops out', () => {
  const trace = project(
    [0, 10, 20, 30].map((time, i) => {
      const sample = point(time, time * 4, 120 + i * 10);
      if (i !== 1) {
        sample[1] = 45 + i * 0.0003;
        sample[2] = 6;
      }
      sample[6] = 85;
      return sample;
    }),
  );
  expect(trace.partialDistance).toBe(false);
  expect(trace.points[1]).toMatchObject({
    position: null,
    pace: 250,
    gradient: 10,
    vertical: 1440,
  });
  expect(seriesPlot(trace.points, 'seconds', 'heartRate').line.match(/M/g)).toHaveLength(1);
  for (const interval of [meters(0, 120), seconds(0, 30)]) {
    expect(intervalStats(trace, interval, false, true)).toMatchObject({
      elapsedSeconds: 30,
      movingSeconds: 30,
      distanceMeters: 120,
      paceSecondsPerKm: 250,
      ascentMeters: 12,
      gaps: 0,
      excludedSeconds: 0,
      sensors: {
        heartRateBpm: { mean: 135, coveredSeconds: 30 },
        cadenceCyclesPerMinute: { mean: 85, coveredSeconds: 30 },
      },
    });
  }
});
it('applies the 30 second sensor threshold at the reported millisecond precision', () => {
  const trace = project([point(0, 0), point(31, 100), point(32, 105), point(43, 155)]);
  const hr = (from: number) =>
    intervalStats(trace, seconds(from, 43), false, true)?.sensors?.heartRateBpm;
  expect(hr(13)).toEqual({ mean: 100, coveredSeconds: 30 });
  expect(hr(13.001)).toEqual({ mean: null, coveredSeconds: 29.999 });
});
it('distinguishes detected stops from timer stops and clips a stationary run', () => {
  const trace = project([point(0, 0), point(10, 40), point(20, 40), point(25, 40), point(30, 60)]);
  expect(intervalStats(trace, seconds(12, 30), false, false)).toMatchObject({
    detectedPauseSeconds: 13,
    recordedPauseSeconds: null,
    movingSeconds: 5,
  });
});
it('assigns a stop at the finish only to the selection that reaches the finish', () => {
  const trace = project([point(0, 0), point(10, 40), point(20, 80), point(40, 80)]);
  expect(intervalStats(trace, meters(0, 40), false, false)).toMatchObject({
    elapsedSeconds: 10,
    detectedPauseSeconds: 0,
  });
  expect(intervalStats(trace, meters(40, 80), false, false)).toMatchObject({
    elapsedSeconds: 30,
    detectedPauseSeconds: 20,
  });
});
it('keeps 100,000 samples selectable while painting fewer vertices', () => {
  const trace = project(Array.from({ length: 100000 }, (_, i) => point(i, 2 * i)));
  const line = seriesPlot(trace.points, 'meters', 'elevation').line;
  expect(line.match(/L/g)!.length).toBeLessThan(5000);
  expect(intervalStats(trace, meters(1, 199997), false, false)).toMatchObject({
    elapsedSeconds: 99998,
    distanceMeters: 199996,
    paceSecondsPerKm: 500,
  });
});
it('bounds interval count and disallows unexpected stream selectors', () => {
  const body = {
    raceId: '45300000-0490-4000-8000-000000000020',
    stamp: { recordingRevision: 1, version: 1, key: 'a'.repeat(64) },
    intervals: [seconds(0, 90)],
  };
  expect(raceIntervalsQuerySchema.parse(body)).toEqual(body);
  for (const patch of [
    { intervals: [] },
    { intervals: Array(5).fill(seconds(0, 90)) },
    { raw: true },
    { intervals: [seconds(5, 5)] },
  ])
    expect(raceIntervalsQuerySchema.safeParse({ ...body, ...patch }).success).toBe(false);
});
