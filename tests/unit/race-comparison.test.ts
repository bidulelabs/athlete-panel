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
    ownerSeconds: null,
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
  it('compares owner elapsed, published finish and watch clocks independently', () => {
    const pair = summaryPair({ ...a, ownerSeconds: 3060 }, { ...b, ownerSeconds: 2880 });
    expect(pair.rows.slice(0, 3)).toMatchObject([
      { metric: 'official', delta: -150 },
      { metric: 'watch', delta: -155 },
      { metric: 'owner', baseline: 3060, value: 2880, delta: -180, percent: -5.882 },
    ]);
  });
  it('counts finishes by event but counts a recorded effort only once across non-baseline races', () => {
    const c = race(2024, 3200, 3210);
    const d = { ...b, activityId: c.activityId };
    const pairs = [summaryPair(a, c), summaryPair(a, d)];
    expect(comparisonResult([a, c, d], a.id, 'official', pairs).trend).toHaveLength(3);
    expect(comparisonResult([a, c, d], a.id, 'watch', pairs).trend).toEqual([]);
    const uploads = new Map([
      [b.id, { key: 'same data' }],
      [c.id, { key: 'same data' }],
    ]);
    const distinct = [summaryPair(a, c), summaryPair(a, b)];
    expect(comparisonResult([a, c, b], a.id, 'watch', distinct, uploads).trend).toEqual([]);
    expect(comparisonResult([a, c, b], a.id, 'official', distinct, uploads).trend).toHaveLength(3);
    expect(comparisonResult([a, c, b], a.id, 'watch', distinct).trend).toHaveLength(3);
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
    const partial = summaryPair(a, { ...b, recording: { ...b.recording!, distanceMeters: 7000 } });
    expect(partial.rows[0]?.delta).toBe(-150);
    expect(partial.rows[1]).toMatchObject({
      value: 2860,
      delta: null,
      exclusion: 'Different recording coverage',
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

import {
  analysisVersion,
  comparisonFromSearch,
  raceComparisonPath,
  type RecordingSample,
  type RecordingTraces,
} from '@athlete-panel/contracts';
import { projectTraces } from '../../plugins/race-analysis/trace-projection';
import { routeIndex } from '../../plugins/race-analysis/comparison-overlap';
import { measuredEffort, compareEfforts } from '../../plugins/race-analysis/comparison-sections';
import { displayUnits } from '../../plugins/race-analysis/trace-display';
import { deltaText } from '../../plugins/race-analysis/comparison-table';

function trace(
  id: string,
  position: (i: number) => number | null = (i) => i,
  gap = -1,
  long = false,
) {
  const samples: RecordingSample[] = [];
  let seconds = 0;
  for (let i = 0; i <= 200; i++) {
    const lat = position(i);
    if (i) seconds += i > 20 && i <= 40 ? 30 : i > 120 && i <= 140 ? 33 : i <= 100 ? 14 : 10;
    const h =
      i <= 20
        ? 500
        : i <= 40
          ? 500 + (i - 20) * 7.5
          : i <= 100
            ? 650 - (i - 40) * 2.5
            : i <= 120
              ? 500
              : i <= (long ? 142 : 140)
                ? 500 + (i - 120) * 7.5
                : 650 - (i - 140) * 5;
    samples.push([
      seconds * 1000,
      lat === null ? null : 45 + (lat * 50) / 111195,
      lat === null ? null : 6,
      h,
      i * 50,
      150,
      80,
      i === gap ? 'gap' : null,
    ]);
  }
  const stamp = { version: analysisVersion, recordingRevision: 1, key: 'a'.repeat(64) };
  const trace: RecordingTraces = {
    ...projectTraces({ format: 'fit', samples, timers: [], processingVersion: 1 }),
    recording: {
      raceId: id,
      recordingRevision: 1,
      source: 'manual',
      provenance: 'owner-upload',
      status: 'recorded',
      sensorsShared: true,
      splitAccess: { stamp, sensors: true },
      coverage: {
        processingVersion: 1,
        format: 'fit',
        timing: 'elapsed',
        elapsedSeconds: seconds,
        timestampedSamples: samples.length,
        missingTimestamps: 0,
        duplicateTimestamps: 0,
        gaps: 0,
        recordedPauses: null,
        series: {},
      },
    },
  };
  return { key: id, index: routeIndex(trace), effort: measuredEffort(trace, true)! };
}
it('collapses duplicate non-baseline uploaded streams with no linked activity for measured trends', () => {
  const base = race(2023, 3150),
    other = race(2024, 3100),
    copy = race(2025, 2900);
  const x = trace(base.id),
    y = trace(other.id);
  const pairs = [other, copy].map((r) => {
    const pair = summaryPair(base, r);
    compareEfforts(pair, x, y);
    return pair;
  });
  const uploads = new Map([
    [base.id, x],
    [other.id, y],
    [copy.id, y],
  ]);
  expect(comparisonResult([base, other, copy], base.id, 'moving', pairs, uploads).trend).toEqual(
    [],
  );
  expect(
    comparisonResult([base, other, copy], base.id, 'official', pairs, uploads).trend,
  ).toHaveLength(3);
});

it('keeps elapsed halves distinct from moving climbing pace, including in imperial display', () => {
  const one = trace(a.id);
  const climb = one.effort.within.find((c) => c.method === 'similar slopes')!;
  const pace = climb.rows.find((r) => r.metric === 'pace')!;
  expect(climb.commonMeters).toBe(1000);
  expect(pace).toMatchObject({ baseline: 600, value: 660, delta: 60, percent: 10 });
  expect(one.effort.within[0]?.rows[0]?.delta).toBeLessThan(0);
  expect(deltaText(pace, displayUnits(false))).toBe('+1:00/km');
  expect(deltaText(pace, displayUnits(true))).toBe('+1:37/mi');
  const other = trace(b.id, undefined, -1, true).effort;
  const late = other.sections.find((r) => r.id === other.within[1]?.section)!;
  expect(late.interval).toMatchObject({ from: 6000, to: 7000 });
  expect(late.stats).toMatchObject({
    movingSeconds: 660,
    excludedSeconds: 0,
    sensors: { heartRateBpm: { coveredSeconds: 660 } },
  });
});
it('excludes reverse traversal, an ambiguous repeated pass, duplicate streams and gaps', () => {
  const first = trace(a.id);
  for (const other of [
    trace(b.id, (i) => 200 - i),
    trace(b.id, (i) => (i <= 100 ? i : 200 - i)),
    first,
  ]) {
    const pair = summaryPair(a, b);
    compareEfforts(pair, first, other);
    expect(pair.sections).toEqual([]);
    expect(pair.exclusions.join()).toMatch(/ambiguous|Same recording/);
  }
  const pair = summaryPair(a, b);
  compareEfforts(pair, first, trace(b.id, undefined, 130));
  expect(pair.sections.some((c) => c.section === 'halves-2' || c.section === 'km-7')).toBe(false);
  expect(pair.rows.find((r) => r.metric === 'stops')?.delta).toBeNull();
});
it('aligns a changed start only over directed overlap and binds links to the explicit selection', () => {
  const changed = summaryPair(a, { ...b, edition: null });
  compareEfforts(
    changed,
    trace(a.id),
    trace(b.id, (i) => i + 20),
  );
  expect(changed.match).toBe('shared sections');
  expect(changed.exclusions.join()).toContain('Unmatched on baseline');
  expect(changed.exclusions.join()).toContain('Unmatched on comparison');
  expect(changed.sections[0]).toMatchObject({
    baselineSection: 'km-2',
    section: 'km-1',
    method: 'directed overlap',
  });
  expect(changed.sections.some((c) => c.section === 'halves-1')).toBe(false);
  const query = {
    raceIds: [b.id, a.id],
    metric: 'stops' as const,
    baselineId: a.id,
    detail: 'splits' as const,
    hideStructured: true,
  };
  const url = new URL(raceComparisonPath(query), 'https://example.test');
  expect(comparisonFromSearch(url.search).data).toEqual(query);
  url.searchParams.set('compare', b.id);
  expect(comparisonFromSearch(url.search).success).toBe(false);
});
