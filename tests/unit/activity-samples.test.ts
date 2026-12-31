import { describe, it, expect } from 'vitest';
import { activitySamplesQuerySchema } from '@athlete-panel/contracts';
import { meanHeartReadings, sampleSummary } from '../../plugins/activity-records/sample-intervals';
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

describe('GPS ordering across the full recording', () => {
  const track = (times: number[]) =>
    times.map((elapsedSeconds) => ({
      elapsedSeconds,
      latitude: 0,
      longitude: elapsedSeconds * 0.00001,
      elevationMeters: null,
      newSegment: false,
    }));
  const window = { from: 0, to: 10 };
  const clean = sampleSummary(window, undefined, track([0, 5, 10, 15, 20])).whole.gps;
  const repeated = sampleSummary(window, undefined, track([0, 5, 10, 15, 15, 20])).whole.gps;

  it('retains the earlier window for duplicates and rejects a backwards clock', () => {
    expect(clean?.coveredSeconds).toBe(10);
    expect(repeated).toEqual(clean);
    expect(sampleSummary(window, undefined, track([0, 5, 10, 15, 14, 20])).whole.gps).toEqual({
      coveredSeconds: 0,
      distanceMeters: null,
    });
  });

  it('collapses identical locations and drops only the two legs adjacent to an uncertain fix', () => {
    const gps = track([0, 5, 10, 10, 15, 20]);
    const full = { from: 0, to: 20 };
    expect(sampleSummary(full, undefined, gps).whole.gps?.coveredSeconds).toBe(20);
    gps[3]!.longitude = 0.01;
    expect(sampleSummary(full, undefined, gps).whole.gps?.coveredSeconds).toBe(10);
    const segment = track([0, 5, 10, 10, 15, 20]);
    segment[3]!.newSegment = true;
    expect(sampleSummary(full, undefined, segment).whole.gps?.coveredSeconds).toBe(10);
    expect(
      sampleSummary(full, undefined, [...gps, { ...gps[5]!, elapsedSeconds: null }]).whole.gps
        ?.distanceMeters,
    ).toBeNull();
  });
});

it('preserves repeated values and distinguishes observations from elapsed coverage', () => {
  const hr = [140, 140, 143, 145, 145, 145].map((bpm, i) => ({
    elapsedSeconds: [0, 0, 0, 2, 3, 4][i]!,
    bpm,
  }));
  const means = meanHeartReadings(hr);
  expect(means.map((r) => r.bpm)).toEqual([141, 145, 145, 145]);
  const summary = sampleSummary({ from: 0, to: 4 }, hr, undefined, means);
  expect(summary.whole.heartRate).toEqual({
    coveredSeconds: 4,
    averageBpm: 143,
    observedSeconds: 3,
    observedAverageBpm: 431 / 3,
  });
});
