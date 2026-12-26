import { describe, expect, it } from 'vitest';
import {
  gradeThresholds,
  analysisVersion,
  raceSplitsQuerySchema,
  raceSplitsResultSchema,
  type RecordingSample,
  type RecordingTraces,
  type RecordingData,
  type SplitPreset,
} from '@athlete-panel/contracts';
import { projectTraces } from '../../plugins/race-analysis/trace-projection';
import { calculateSplits } from '../../plugins/race-analysis/recorded-splits';
import { displayUnits } from '../../plugins/race-analysis/trace-display';
import { intervalStats } from '../../plugins/race-analysis/interval-stats';

const sample = (
  distance: number | null,
  seconds: number,
  height: number | null = 100,
): RecordingSample => [seconds * 1000, null, null, height, distance, 150, 80, null];
function trace(samples: RecordingSample[], timers: RecordingData['timers'] = []): RecordingTraces {
  const data = projectTraces({ samples, format: 'fit', processingVersion: 1, timers });
  const stamp = { version: analysisVersion, recordingRevision: 3, key: 'e'.repeat(64) };
  return {
    ...data,
    recording: {
      raceId: '00000000-0000-4000-8000-000000000001',
      recordingRevision: 3,
      source: 'manual',
      provenance: 'owner-upload',
      status: 'recorded',
      sensorsShared: true,
      splitAccess: { stamp, sensors: true },
      intervalAccess: { stamp, sensors: true },
      coverage: {
        processingVersion: 1,
        format: 'fit',
        timing: 'elapsed',
        elapsedSeconds: data.points.at(-1)?.seconds ?? 0,
        timestampedSamples: samples.length,
        missingTimestamps: 0,
        duplicateTimestamps: 0,
        gaps: 0,
        recordedPauses: timers.length ? { count: 1, seconds: 30 } : null,
        series: {},
      },
    },
  };
}
const splits = (samples: RecordingSample[], preset: SplitPreset = 'km') =>
  raceSplitsResultSchema.parse(calculateSplits(trace(samples), preset, false));
function road(meters: number) {
  return Array.from({ length: meters / 100 + 1 }, (_, i) =>
    sample(i * 100, i <= 50 ? i * 31.2 : 1560 + 28.8 * (i - 50)),
  );
}

describe('recorded splits', () => {
  it('includes near-stop distance and time in intervals and splits even without chart pace', () => {
    const recording = trace([sample(0, 0), sample(100, 30), sample(100.12, 60), sample(1000, 330)]);
    expect(recording.points[2]!.pace).toBeNull();
    expect(
      intervalStats(recording, { axis: 'seconds', from: 30, to: 60 }, false, false),
    ).toMatchObject({
      distanceMeters: 0.12,
      elapsedSeconds: 30,
      movingSeconds: 30,
      paceSecondsPerKm: 250000,
    });
    expect(calculateSplits(recording, 'km', false).rows[0]!.stats).toMatchObject({
      distanceMeters: 1000,
      elapsedSeconds: 330,
      paceSecondsPerKm: 330,
    });
  });
  it('uses the measured length and assigns exactly one remainder', () => {
    for (const [preset, full] of [
      ['km', 10],
      ['5km', 2],
    ] as const) {
      const result = splits(road(10400), preset);
      expect(result.totalRows).toBe(full + 1);
      expect(result.rows.at(-1)).toMatchObject({
        partial: true,
        fromMeters: 10000,
        toMeters: 10400,
        previousId: null,
        stats: { distanceMeters: 400 },
      });
      expect(splits(road(10000), preset).rows).toHaveLength(full);
    }
    expect(splits(road(10000), 'mile').rows[0]!.toMeters).toBe(1609.344);
    expect(splits([sample(0, 0), sample(10, 4)]).rows[0]).toMatchObject({
      partial: true,
      stats: { elapsedSeconds: 4 },
    });
  });
  it('compares measured halves and like kilometres on elapsed time and reports their denominators', () => {
    const r = splits(road(10000));
    expect(r.halves).toMatchObject({
      firstValue: 1560,
      lastValue: 1440,
      change: -120,
      direction: 'faster',
      basis: 'elapsedSeconds',
      firstDistanceMeters: 5000,
      lastDistanceMeters: 5000,
    });
    expect(r.rows[5]).toMatchObject({ previousId: 'km-5', elapsedChangeSeconds: -24 });
    expect(r.rows.at(-1)!.cumulativeElapsedSeconds).toBe(3000);
    expect(splits([sample(0, 0), sample(10, 4), sample(20, 8)]).halves?.direction).toBe('even');
    expect(splits([sample(0, 0), sample(10, 4), sample(20, 10)]).halves?.direction).toBe('slower');
  });
  it('counts a timer stop at the boundary once, without changing moving pace', () => {
    const data = trace(
      [sample(0, 0), sample(1000, 300), sample(1000, 330), sample(2000, 630)],
      [
        [0, 'start'],
        [300000, 'stop'],
        [330000, 'start'],
      ],
    );
    const result = calculateSplits(data, 'km', true);
    expect(result.rows.map((r) => r.stats.elapsedSeconds)).toEqual([300, 330]);
    expect(result.rows.map((r) => r.movingPaceSecondsPerKm)).toEqual([300, 300]);
    expect(result.halves?.change).toBe(30);
    expect(result.bands[3]?.elapsedSeconds).toBe(630);
  });
  it('excludes distance across a gap, keeps exact chart coordinates and withholds missing halves', () => {
    const samples = [
      sample(0, 0),
      sample(500, 150),
      sample(900, 240),
      sample(1500, 420),
      sample(2000, 570),
    ];
    samples[2]![7] = 'gap';
    const data = trace(samples),
      result = calculateSplits(data, 'km', false);
    expect(result).toMatchObject({
      partialDistance: true,
      measuredMeters: 1600,
      excludedSeconds: 90,
      halves: null,
    });
    expect(result.rows[0]).toMatchObject({
      interval: { from: 0, to: 1400 },
      stats: { gaps: 1, distanceMeters: 1000 },
      movingPaceSecondsPerKm: null,
    });
    for (const row of result.rows) {
      expect(intervalStats(data, row.interval, false, false)).toEqual(row.stats);
      expect(row.ownerPath).toContain('to=' + row.interval.to);
    }
    expect(splits(samples, 'terrain').rows).toHaveLength(2);
  });
  it('never infers motion from an impossible GPS jump, duplicate time or a zero-distance recording', () => {
    const gps: RecordingSample[] = [
      [0, 45, 6, 0, null, null, null, null],
      [1000, 46, 6, 0, null, null, null, null],
    ];
    expect(splits(gps)).toMatchObject({
      partialDistance: true,
      measuredMeters: 0,
      rows: [],
      halves: null,
    });
    expect(splits([sample(0, 0), sample(100, 0)])).toMatchObject({
      halves: null,
      rows: [{ complete: false, movingPaceSecondsPerKm: null }],
    });
    expect(splits([sample(0, 0), sample(0, 10)])).toMatchObject({ rows: [], elapsedSeconds: 10 });
  });
  it('withholds moving comparisons when timing or distance drops out within a section', () => {
    const missing = trace(
      [sample(0, 0), sample(100, 30), sample(null, 40), sample(200, 45), sample(300, 75)],
      [[0, 'start']],
    );
    expect(calculateSplits(missing, 'km', false).rows[0]).toMatchObject({
      complete: false,
      movingPaceSecondsPerKm: null,
    });
    const sameClock = splits([sample(0, 0), sample(100, 30), sample(200, 30), sample(300, 60)]);
    expect(sameClock.halves).toBeNull();
    expect(sameClock.rows[0]).toMatchObject({
      movingPaceSecondsPerKm: null,
      stats: { distanceMeters: 300, paceSecondsPerKm: 300 },
    });
  });
  it('keeps elapsed time and altitude from unmeasured edges out of measured grades', () => {
    const data = trace([
      sample(0, 0),
      sample(100, 30),
      sample(null, 40, 120),
      sample(200, 45, 140),
      sample(300, 75, 140),
    ]);
    const result = calculateSplits(data, 'terrain', true);
    expect(result).toMatchObject({
      measuredMeters: 200,
      elapsedSeconds: 75,
      excludedSeconds: 15,
      partialDistance: true,
    });
    expect(result.bands[3]).toMatchObject({
      distanceMeters: 200,
      elapsedSeconds: 60,
      ascentMeters: 0,
    });
    expect(result.bands[7]).toMatchObject({
      distanceMeters: 0,
      elapsedSeconds: 15,
      ascentMeters: 40,
    });
    expect(result.rows).toHaveLength(2);
    expect(result.rows[1]).toMatchObject({
      kind: 'runnable',
      complete: false,
      meanGradePercent: 0,
      gradeBand: 3,
      stats: {
        elapsedSeconds: 45,
        gaps: 1,
        excludedSeconds: 15,
        ascentMeters: 0,
        elevationCoverageSeconds: 30,
      },
    });
    expect(intervalStats(data, { axis: 'seconds', from: 0, to: 75 }, false, true)).toMatchObject({
      ascentMeters: 40,
      elevationCoverageSeconds: 75,
      sensors: { heartRateBpm: { coveredSeconds: 75 } },
    });
  });
  it('never smooths the final elevation before a pause, distance reset, or inferred GPS gap', () => {
    const samples = [sample(0, 0), sample(100, 10, 120), sample(200, 20)];
    expect(trace(samples).points[1]?.elevation).toBe(100);
    const paused = trace(samples, [
      [0, 'start'],
      [10000, 'stop'],
      [20000, 'start'],
    ]);
    const reset = trace([...samples.slice(0, 2), sample(0, 20)]);
    const jump = trace([
      sample(0, 0),
      [10000, 45, 6, 120, 100, null, null, null],
      [20000, 46, 6, 100, null, null, null, null],
    ]);
    for (const data of [paused, reset, jump]) {
      expect(data.points[2]?.breakBefore).toBeTruthy();
      expect(data.points[1]?.elevation).toBe(120);
      expect(calculateSplits(data, 'km', false).rows[0]?.stats.ascentMeters).toBe(20);
    }
  });
  it('reports 600 m per moving hour and no slope comparison when the second climb is much steeper', () => {
    const climb = Array.from({ length: 61 }, (_, i) => sample(i * 50, i * 30, i * 5));
    const result = splits(climb, 'terrain');
    expect(result.rows).toMatchObject([
      {
        kind: 'climb',
        meanGradePercent: 10,
        verticalMetersPerMovingHour: 600,
        stats: { movingSeconds: 1800, ascentMeters: 300 },
      },
    ]);
    const end = (rise: number) =>
      splits([...climb, sample(6000, 3600, 0), sample(9000, 5700, rise)], 'terrain');
    expect(end(600).climbs).toBeNull();
    expect(end(300).climbs).toMatchObject({
      firstId: 'terrain-1',
      lastId: 'terrain-3',
      basis: 'movingSecondsPerKm',
      change: 100,
    });
    expect(end(300).rows[1]).toMatchObject({ kind: 'descent', verticalMetersPerMovingHour: 600 });
  });
  it('partitions every exact threshold and reconciles variable sample rates and mixed coverage', () => {
    let h = 400;
    const samples = [sample(0, 0, h)];
    const rates = [-25, ...gradeThresholds];
    for (const [i, grade] of rates.entries()) {
      for (let j = 1; j <= i + 1; j++) {
        const d = i * 100 + (j * 100) / (i + 1);
        samples.push(sample(d, d / 4, h + (j * grade) / (i + 1)));
      }
      h += grade;
    }
    const exact = [sample(0, 0, 400)];
    for (const [i, grade] of rates.entries())
      exact.push(sample(100 * (i + 1), 25 * (i + 1), exact[i]![3]! + grade));
    const all = splits([...exact, sample(800, 200, null)], 'terrain');
    expect(all.bands.map((b) => b.distanceMeters)).toEqual(Array(8).fill(100));
    expect(all.bands.map((b) => b.elapsedSeconds)).toEqual(Array(8).fill(25));
    const result = splits(samples, 'terrain');
    const source = intervalStats(
      trace(samples),
      { axis: 'meters', from: 0, to: 700 },
      false,
      false,
    )!;
    for (const key of [
      'distanceMeters',
      'elapsedSeconds',
      'ascentMeters',
      'descentMeters',
    ] as const) {
      expect(result.bands.reduce((n, b) => n + (b[key] ?? 0), 0)).toBeCloseTo(source[key]!, 2);
      expect(result.rows.reduce((n, r) => n + (r.stats[key] ?? 0), 0)).toBeCloseTo(source[key]!, 2);
    }
  });
  it('distinguishes flat, missing and noisy terrain, filters isolated spikes and merges a short interruption', () => {
    const straight = Array.from({ length: 101 }, (_, i) =>
      sample(i * 10, i * 3, i === 44 ? 160 : 100),
    );
    expect(splits(straight, 'terrain').rows).toMatchObject([
      { kind: 'runnable', stats: { ascentMeters: 0 } },
    ]);
    expect(splits([sample(0, 0, null), sample(300, 90, null)], 'terrain').rows).toMatchObject([
      { kind: 'unknown', meanGradePercent: null },
    ]);
    const rolling = Array.from({ length: 31 }, (_, i) => sample(i * 50, i * 20, 100 + (i % 2) * 2));
    expect(splits(rolling, 'terrain').rows).toMatchObject([{ kind: 'runnable' }]);
    const interrupted = [
      sample(0, 0, 10),
      sample(200, 100, 30),
      sample(250, 120, 30),
      sample(500, 240, 55),
    ];
    expect(splits(interrupted, 'terrain').rows).toMatchObject([
      { kind: 'climb', stats: { ascentMeters: 45 } },
    ]);
  });
  it('keeps stable split references through paging, repeated positions and unit changes', () => {
    const samples = road(51100);
    for (const p of samples) {
      p[1] = 45;
      p[2] = 6;
    }
    const data = trace(samples),
      first = calculateSplits(data, 'km', false),
      second = calculateSplits(data, 'km', false, 2);
    expect(first.nextPage).toBe(2);
    expect(second.rows[0]).toMatchObject({
      id: 'km-51',
      previousId: 'km-50',
      interval: { from: 50000, to: 51000 },
    });
    const r = second.rows[0]!;
    expect(displayUnits(true).distance(r.interval.from)).toBe('31.07 mi');
    expect(displayUnits(false).distance(r.interval.from)).toBe('50.00 km');
    expect(second.nextPage).toBeNull();
    expect(raceSplitsQuerySchema.safeParse({ ...first, raw: true }).success).toBe(false);
  });
});
