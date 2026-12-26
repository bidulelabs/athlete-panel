import { describe, expect, it } from 'vitest';
import { performanceComparisonSchema } from '@athlete-panel/contracts';
import {
  change,
  comparisonResult,
  summaryPair,
  type RaceFacts,
} from '../../plugins/race-analysis/comparison-summary';

function race(year: number, official: number | null, watch?: number): RaceFacts {
  const id = '00000000-0000-4000-8000-00000000' + year;
  return {
    id,
    title: 'Summit Falls',
    date: year + '-06-14',
    type: 'trail',
    status: 'finished',
    edition: { series: 'Summit Falls', variant: 'Trail', distanceMeters: 10000 },
    official,
    reportedPartial: null,
    revision: 'a'.repeat(64),
    activityId: watch ? id : null,
    timeSeconds: official,
    timeSource: 'official',
    ...(watch && {
      recording: {
        source: 'watch' as const,
        durationSeconds: watch,
        distanceMeters: 10000,
        ascentMeters: 300,
        paceSecondsPerKm: watch / 10,
      },
    }),
  };
}
const a = race(2025, 3000, 3015),
  b = race(2026, 2850, 2860);
describe('comparison v1', () => {
  it('changes the denominator on reversal and keeps clocks independent', () => {
    expect(summaryPair(a, b).rows.slice(0, 2)).toMatchObject([
      { metric: 'official', delta: -150, percent: -5 },
      { metric: 'watch', delta: -155, percent: -5.141 },
    ]);
    expect(summaryPair(b, a).rows[0]).toMatchObject({ delta: 150, percent: 5.263 });
    expect(summaryPair(race(2024, 3000), b).rows[0]?.delta).toBe(-150);
    expect(summaryPair(a, { ...b, official: null }).rows[0]?.delta).toBeNull();
    expect(change('stops', 'Timer', 's', 'timer', 0, 20)).toMatchObject({
      delta: 20,
      percent: null,
    });
  });
  it('keeps facts without ranking a DNF, duplicate watch, or changed course', () => {
    const dnf = summaryPair(a, { ...b, status: 'dnf', reportedPartial: 6000 });
    expect(dnf.rows[0]?.delta).toBeNull();
    expect(dnf.rows.find((r) => r.metric === 'partial')?.value).toBe(6000);
    expect(summaryPair(a, { ...b, activityId: a.activityId }).rows[1]?.delta).toBeNull();
    expect(
      summaryPair(a, { ...b, edition: { ...b.edition!, distanceMeters: 12000 } }),
    ).toMatchObject({
      match: 'uncertain',
      reasons: expect.arrayContaining(['Different distances']),
    });
    expect(summaryPair(a, { ...b, edition: null }).match).toBe('broadly similar');
  });
  it('validates distinct comparable sources and orders an eligible trend independently of selection', () => {
    const c = race(2024, 3200);
    const result = performanceComparisonSchema.parse(
      comparisonResult([b, c, a], a.id, 'official', [summaryPair(a, b), summaryPair(a, c)]),
    );
    expect(result.trend.map((r) => r.value)).toEqual([3200, 3000, 2850]);
    expect(performanceComparisonSchema.safeParse({ ...result, baselineId: b.id }).success).toBe(
      false,
    );
  });
});
