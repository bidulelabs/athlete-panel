import { expect, it } from 'vitest';
import {
  activityComparisonFromLink,
  activityComparisonQuerySchema,
  performanceComparisonSchema,
} from '@athlete-panel/contracts';
import { compareRecordings } from '../../plugins/activity-records/compare-recordings';
import { label, rangeLabel } from '../../plugins/activity-records/comparison-chart';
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
    { ...b, option: { ...b.option, durationSeconds: 440 } },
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
