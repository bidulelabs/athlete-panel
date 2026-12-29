import { it, expect } from 'vitest';
import { activitySamplesQuerySchema } from '@athlete-panel/contracts';
import { sampleSummary } from '../../plugins/activity-records/sample-intervals';
import { appleTreadmill } from '../fixtures/apple-health';

it('compares elapsed halves after warm-up, weighting irregular readings by covered time', () => {
  const { workout, campioni, window } = appleTreadmill();
  const hr = campioni.map((s) => ({
    elapsedSeconds: (Date.parse(s.inizio) - Date.parse(workout.inizio)) / 1000,
    bpm: s.valore,
  }));
  const result = sampleSummary(window, [...hr, { elapsedSeconds: 902, bpm: 140 }]);
  expect(result.firstHalf.heartRate).toEqual({ averageBpm: 140, coveredSeconds: 1800 });
  expect(result.secondHalf.heartRate).toEqual({ averageBpm: 146, coveredSeconds: 1800 });
  expect(result.heartRateChangePercent).toBeCloseTo(4.2857, 4);
  expect(result.whole.heartRate?.averageBpm).toBe(143);
  expect(result.whole).not.toHaveProperty('gps');
  const empty = sampleSummary(window, []);
  expect(empty.whole.heartRate).toEqual({ coveredSeconds: 0, averageBpm: null });
  expect(empty.heartRateChangePercent).toBeNull();
});

it('preserves conflicts, missing readings and long gaps without fabricating coverage', () => {
  const readings = [
    { elapsedSeconds: 0, bpm: 139 },
    { elapsedSeconds: 10, bpm: 142 },
    { elapsedSeconds: 10, bpm: 143 },
    { elapsedSeconds: 20, bpm: 150 },
    { elapsedSeconds: 51, bpm: 155 },
    { elapsedSeconds: 52, bpm: null },
    { elapsedSeconds: 60, bpm: 155 },
  ];
  const summary = sampleSummary({ from: 0, to: 60 }, readings, []);
  expect(summary.whole).toMatchObject({
    heartRate: { coveredSeconds: 0, averageBpm: null },
    gps: { coveredSeconds: 0, distanceMeters: null },
  });
  expect(summary.heartRateChangePercent).toBeNull();
});
it('keeps stationary seconds, splits timed legs and excludes segment breaks and long jumps', () => {
  const gps = [0, 5, 10, 15, 20, 36].map((elapsedSeconds, i) => ({
    elapsedSeconds,
    newSegment: i === 3,
    latitude: 0,
    longitude: [0, 0, 0.0001, 0.001, 1, 1.0001][i]!,
    elevationMeters: null,
  }));
  const result = sampleSummary({ from: 0, to: 15 }, undefined, gps);
  expect(result.firstHalf.gps?.distanceMeters).toBeCloseTo(5.56, 1);
  expect(result.whole.gps?.coveredSeconds).toBe(10);
  expect(sampleSummary({ from: 0, to: 36 }, undefined, gps).whole.gps).toEqual(result.whole.gps);
  expect(result.whole).not.toHaveProperty('heartRate');
  expect(result).not.toHaveProperty('heartRateChangePercent');
});
it('requires explicit nonempty streams and a bounded valid window or cursor', () => {
  const q = {
    id: '00000000-0000-4000-8000-000000000001',
    revision: 'a'.repeat(64),
    streams: ['gps'],
  };
  for (const extra of [
    { streams: [] },
    { streams: ['gps', 'gps'] },
    { streams: ['all'] },
    { window: { from: 5, to: 5 } },
    { after: { offset: 1 } },
    { raw: true },
  ])
    expect(activitySamplesQuerySchema.safeParse({ ...q, ...extra }).success).toBe(false);
});

it('includes the early rise across a complete 45-minute trial after 20 minutes of warm-up', () => {
  const hr = Array.from({ length: 140 }, (_, i) => ({
    elapsedSeconds: i * 30,
    bpm: i < 40 ? 130 : i < 70 ? 155 : 167,
  }));
  const result = sampleSummary({ from: 1200, to: 3900 }, hr);
  expect(result.whole.heartRate).toEqual({ averageBpm: 163, coveredSeconds: 2700 });
  expect(result.secondHalf.heartRate?.averageBpm).toBe(167);
});
