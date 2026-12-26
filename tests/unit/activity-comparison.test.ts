import { expect, it } from 'vitest';
import {
  activityComparisonFromLink,
  activityComparisonQuerySchema,
  performanceComparisonSchema,
} from '@athlete-panel/contracts';
import { compareRecordings } from '../../plugins/activity-records/compare-recordings';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  DifferenceChart,
  label,
  rangeLabel,
} from '../../plugins/activity-records/comparison-chart';
import { climb, climbQuery } from '../fixtures/activity-comparisons';
import { intervalStats } from '../../plugins/race-analysis/interval-stats';
import { intervalStats as sharedStats } from '../../plugins/activity-records/public/shared';

it('shares the race interval definition, splits 30 s gained into 10 moving + 20 stopped, preserves SI bounds', () => {
  const rows = [climb(0), climb(1)];
  const q = climbQuery(rows.map((r) => r.option));
  const view = compareRecordings(q, rows, true);
  expect(intervalStats).toBe(sharedStats);
  expect(performanceComparisonSchema.parse(view.result)).toEqual(view.result);
  expect(view.matches[0].status).toBe('exact');
  expect(view.result.pairs[0].rows.slice(0, 3)).toMatchObject([
    { delta: -30, percent: -5 },
    { delta: -10 },
    { delta: -20 },
  ]);
  expect(view.intervals[0]).toMatchObject({
    gradePercent: 5.4,
    sensors: { heartRate: { coveredSeconds: 595, mean: 145 }, power: { mean: 190 } },
  });
  expect(label(2000, false, true)).toBe('1.24 mi');
  const clipped = { ...q, window: { from: 250, to: 1750 } };
  const clip = compareRecordings(clipped, rows, true);
  expect(rangeLabel(clip.intervals[0].bounds, false, true)).toBe('0.16–1.09 mi');
  expect(clip.intervals[0].stats?.distanceMeters).toBe(1500);
  expect(
    activityComparisonFromLink(
      new URL(clip.ownerPath, 'https://example.test').searchParams.get('compareActivities')!,
    ),
  ).toEqual(clipped);
  expect(
    compareRecordings({ ...q, baselineId: rows[1].option.id }, rows).result.pairs[0].rows[2],
  ).toMatchObject({ percent: null, delta: 20 });
});
it('does not rank ambiguous loops, gaps, resets, conflicting summaries, duplicates or unrelated sports', () => {
  const a = climb(0),
    b = climb(1);
  const q = climbQuery([a.option, b.option]);
  const loop = climb(1);
  loop.fixes.forEach((f, i) => {
    if (i > 285) f.latitude = loop.fixes[570 - i].latitude;
  });
  const gap = climb(1);
  gap.grid!.distanceMeters![100] = 0;
  for (const other of [
    loop,
    gap,
    { ...b, start: a.start },
    { ...b, option: { ...b.option, sport: 'running' } },
    { ...b, option: { ...b.option, elapsedSeconds: 440 } },
    { ...b, grid: { ...b.grid!, distanceMeters: null } },
    { ...b, fixes: [] },
  ]) {
    const pair = compareRecordings(q, [a, other]).result.pairs[0];
    expect(pair.exclusions.length).toBeGreaterThan(0);
    expect(pair.rows.every((r) => r.delta === null)).toBe(true);
  }
  expect(
    activityComparisonQuerySchema.safeParse({ ...q, sources: [q.sources[0], q.sources[0]] })
      .success,
  ).toBe(false);
  expect(
    activityComparisonQuerySchema.safeParse({ ...q, baselineId: climb(2).option.id }).success,
  ).toBe(false);
});
it('compares equal times without distance and reports partial coverage, grade uncertainty and a bounded trend', () => {
  const rows = [climb(0), climb(1), climb(2)];
  const q = climbQuery(rows.map((r) => r.option));
  expect(compareRecordings({ ...q, method: 'similar gradient' }, rows).matches[0].status).toBe(
    'approximate',
  );
  expect(compareRecordings(q, rows).result.trend.map((t) => t.value)).toEqual([600, 570, 590]);
  rows[0].grid!.distanceMeters = null;
  rows[1].grid!.heartRateBpm!.fill(null, 0, 50);
  const view = compareRecordings(
    { ...q, method: 'equal time', metric: 'power', direction: 'higher', length: 120 },
    rows,
  );
  expect(view.intervals[0].stats?.movingSeconds).toBeNull();
  expect(view.result.pairs[0].rows.find((r) => r.metric === 'power')?.delta).toBe(5);
  expect(view.result.pairs[0].rows.find((r) => r.metric === 'heartRate')?.delta).toBeNull();
});

it('includes the last whole watt bucket on a timed trainer repeat without inventing motion', () => {
  const rows = [climb(0), climb(1)];
  for (const r of rows) {
    r.option.elapsedSeconds = r.option.durationSeconds!;
    r.grid!.count--;
    r.grid!.watts!.pop();
    r.grid!.distanceMeters = null;
    r.fixes = [];
  }
  const q = climbQuery(rows.map((r) => r.option));
  const view = compareRecordings(
    { ...q, method: 'equal time', metric: 'power', direction: 'higher', length: 570 },
    rows,
  );
  expect(view.intervals[1].sensors.power).toEqual({ mean: 195, coveredSeconds: 570 });
  expect(view.intervals[1].stats).toMatchObject({
    movingSeconds: null,
    distanceMeters: null,
    stoppedSeconds: null,
  });
  expect(view.result.pairs[0].rows.find((r) => r.metric === 'power')?.delta).toBe(5);
});

it('excludes conflicting distance and derived motion on both axes but keeps timed sensor evidence', () => {
  const records = [climb(0), climb(1), climb(2)];
  const q = climbQuery(records.map((r) => r.option));
  records[1].option.distanceMeters = 1200;
  const timed = {
    ...q,
    method: 'equal time' as const,
    length: 120,
    metric: 'distance' as const,
    direction: 'higher' as const,
  };
  const v = compareRecordings(timed, records, true);
  expect(v.matches.map((m) => m.status)).toEqual(['insufficient coverage', 'exact']);
  expect(v.result.trend).toEqual([]);
  expect(v.intervals[1]).toMatchObject({
    gradePercent: null,
    distanceMeters: 1200,
    stats: {
      distanceMeters: null,
      movingSeconds: null,
      stoppedSeconds: null,
      detectedPauseSeconds: null,
      paceSecondsPerKm: null,
      elapsedSeconds: 120,
    },
  });
  const rows = v.result.pairs[0].rows;
  for (const metric of ['distance', 'pace', 'stops', 'moving'])
    expect(rows.find((r) => r.metric === metric)).toMatchObject({
      value: null,
      delta: null,
      percent: null,
      exclusion: expect.stringMatching(/conflicts with the summary/),
    });
  expect(rows.find((r) => r.metric === 'power')?.delta).toBe(5);
  for (const method of ['equal distance', 'confirmed section', 'similar gradient'] as const) {
    const pair = compareRecordings({ ...q, method }, records).result.pairs[0];
    expect(pair.rows.every((r) => r.delta === null)).toBe(true);
    expect(pair.exclusions).toContain('Measured distance conflicts with the summary.');
  }
  const timedPower = compareRecordings(
    { ...timed, metric: 'power', sources: q.sources.slice(0, 2) },
    records.slice(0, 2),
    true,
  );
  expect(timedPower.matches[0].status).toBe('exact');
  expect(timedPower.result.pairs[0].exclusions).toEqual([]);
  expect(timedPower.plot?.points.every((p) => p.moving === null)).toBe(true);
  expect(timedPower.plot?.stops).toEqual([]);
  records[1].option.distanceMeters = 2100;
  expect(compareRecordings(timed, records).matches[0].status).toBe('exact');
});

it('locates whole and clipped stops by source even across many buckets and cancelling curves', () => {
  const a = climb(0),
    b = climb(1);
  const records = [a, b];
  const q = climbQuery(records.map((r) => r.option));
  const stop = { sourceId: a.option.id, from: 1000, to: 1000, durationSeconds: 20 };
  expect(compareRecordings(q, records, true).plot?.stops).toEqual([stop]);
  expect(compareRecordings(q, records)).not.toHaveProperty('plot');
  const timed = {
    ...q,
    method: 'equal time' as const,
    metric: 'distance' as const,
    direction: 'higher' as const,
    length: 120,
    sources: q.sources.map((s, i) => ({ ...s, from: i ? 240 : 250 })),
  };
  const first = { ...stop, from: 40, to: 60 };
  expect(compareRecordings(timed, records, true).plot?.stops).toEqual([first]);
  b.grid!.distanceMeters = b.grid!.distanceMeters!.map(
    (_, t) => (2000 * (t - Math.min(20, Math.max(0, t - 280)))) / 550,
  );
  const both = compareRecordings(timed, records, true);
  expect(both.plot?.points.every((p) => p.moving === 0)).toBe(true);
  expect(both.plot?.stops).toEqual([first, { ...first, sourceId: b.option.id }]);
  expect(both.intervals.map((r) => r.stats?.stoppedSeconds)).toEqual([20, 20]);
  const html = renderToStaticMarkup(
    createElement(DifferenceChart, {
      plot: both.plot!,
      baselineId: q.baselineId,
      time: true,
      miles: false,
    }),
  );
  expect(html).toContain('Detected stop · Baseline · 0:40 · 0:20');
  expect(html).toContain('Detected stop · Compared · 0:40 · 0:20');
  const clipped = compareRecordings(
    { ...timed, sources: timed.sources.map((s) => ({ ...s, from: s.from + 45 })), length: 60 },
    records,
    true,
  );
  expect(clipped.plot?.stops.map((s) => [s.from, s.to, s.durationSeconds])).toEqual([
    [0, 15, 15],
    [0, 15, 15],
  ]);
  expect(clipped.intervals.map((r) => r.stats?.stoppedSeconds)).toEqual([15, 15]);
});
it('distinguishes elapsed clocks from timers, supports legacy timed tracks and excludes unverifiable samples', () => {
  const records = [climb(0), climb(1)];
  const q = climbQuery(records.map((r) => r.option));
  for (const [i, r] of records.entries()) {
    const elapsed = i ? 660 : 630;
    r.option.elapsedSeconds = elapsed;
    r.option.durationSeconds = i ? 600 : 630;
    r.grid!.count = elapsed + 1;
    r.grid!.distanceMeters = Array.from({ length: elapsed + 1 }, (_, n) => (2000 * n) / elapsed);
    r.grid!.watts = Array(elapsed + 1).fill(i ? 210 : 200);
    r.fixes = [];
  }
  const pair = compareRecordings({ ...q, method: 'equal distance' }, records);
  expect(pair.matches[0]).toMatchObject({ status: 'exact', improved: false });
  expect(pair.result.pairs[0].rows[0]).toMatchObject({ baseline: 630, value: 660, delta: 30 });
  const timed = {
    ...q,
    method: 'equal time' as const,
    length: 120,
    metric: 'power' as const,
    direction: 'higher' as const,
  };
  const b = records[1];
  b.grid!.watts!.fill(0, 0, 1);
  expect(compareRecordings(timed, records).matches[0].improved).toBeNull();
  b.grid!.sampleSeconds = 2;
  b.grid!.count = 331;
  expect(compareRecordings(timed, records).intervals[1].sensors.power?.mean).toBeNull();
  delete b.option.elapsedSeconds;
  expect(compareRecordings(timed, records).matches[0].status).toBe('insufficient coverage');
  const legacy = climb(1);
  legacy.option.durationSeconds = 540;
  expect(
    compareRecordings({ ...q, method: 'equal distance' }, [records[0], legacy]).result.pairs[0]
      .rows[0].value,
  ).toBe(570);
});
