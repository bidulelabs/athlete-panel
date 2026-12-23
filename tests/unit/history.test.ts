import { expect, it } from 'vitest';
import {
  agentScopeSchema,
  planningScopeSchema,
  historyScopeSchema,
  addCalendarYears,
  agentCommandsSchema,
  commandsSchema,
  historicalRecord,
  type HistoryScope,
  type HistoryQuery,
} from '../../packages/contracts/src';
import {
  historyPeriods,
  summaryWindow,
  historySummaryAccumulator,
} from '../../plugins/agent-bridge/history-summary';
import { historyReadSelection } from '../../plugins/agent-bridge/history-query';
import { sanitizeHistoryRecord } from '../../plugins/agent-bridge/history-policy';
const scope = {
  from: '2024-01-01',
  to: '2024-01-31',
  includeNotes: false,
  categories: ['activities', 'health', 'training'],
  weekStartsOn: 1,
} satisfies HistoryScope;
const q: HistoryQuery & { from: string; to: string } = {
  ...scope,
  period: 'month',
  limit: 100,
  section: 'core',
};
it('uses category allowlists and reports unsupported older fields without fabricating facts', () => {
  expect(
    historicalRecord('health', 'reading', '2024-01-01', {
      metric: 'steps',
      value: 'old-number',
      durationSeconds: 99,
      gps: [1, 2],
      raw: { secret: 'excluded' },
    }).data,
  ).toEqual({ metric: 'steps', unsupportedFields: ['value'] });
  expect(
    historicalRecord('activities', 'activity', '2024-01-01', {
      durationSeconds: 0,
      distanceMeters: null,
      metric: 'steps',
      value: 20,
    }).data,
  ).toEqual({ durationSeconds: 0, distanceMeters: null });
  expect(() =>
    historicalRecord('coverage', 'window', '2024-01-01', {
      stream: 'sleep',
      from: '2024-01-01',
      to: '2024-01-31',
      lastScannedAt: '2024-02-01',
    }),
  ).toThrow();
});
it('keeps encrypted transport values out of owning database selections', () => {
  const selected = historyReadSelection(
    { ...q, reviewToken: 'private-review', cursor: 'private-cursor' },
    { take: 101, facts: false },
  );
  expect(selected).toMatchObject({ from: q.from, to: q.to, take: 101, facts: false });
  expect(selected).not.toHaveProperty('reviewToken');
  expect(selected).not.toHaveProperty('cursor');
  expect(selected).not.toHaveProperty('limit');
  expect(selected).not.toHaveProperty('period');
});
it('accepts explicit open ends and long periods while keeping legacy grants bounded', () => {
  expect(historyScopeSchema.parse({ ...scope, from: null }).from).toBeNull();
  expect(planningScopeSchema.parse({ from: scope.to, to: null }).to).toBeNull();
  const long = { from: '2001-01-01', to: '2035-09-10' };
  expect(historyScopeSchema.safeParse({ ...scope, ...long }).success).toBe(true);
  expect(planningScopeSchema.safeParse(long).success).toBe(true);
  expect(agentScopeSchema.safeParse(long).success).toBe(false);
  for (const dates of [
    { from: '2026-01-02', to: '2026-01-01' },
    { from: null, to: null },
    { from: undefined, to: undefined },
  ]) {
    expect(historyScopeSchema.safeParse({ ...scope, ...dates }).success).toBe(false);
    expect(planningScopeSchema.safeParse(dates).success).toBe(false);
  }
  expect(
    planningScopeSchema.safeParse({
      from: scope.to,
      to: null,
      logOnly: 'workout.logStrengthLoads',
      allowStrengthLogs: true,
    }).success,
  ).toBe(false);
  expect(addCalendarYears('2024-02-29', 1)).toBe('2025-02-28');
});
it.each([
  ['2024-03-01', '2025-03-01', '2025-03-02'],
  ['2024-02-29', '2025-02-28', '2025-03-01'],
  ['2023-02-28', '2024-02-28', '2024-02-29'],
])('limits logging from %s to its inclusive anniversary %s', (from, last, outside) => {
  const log = { from, logOnly: 'workout.logStrengthLoads', allowStrengthLogs: true };
  expect(planningScopeSchema.safeParse({ ...log, to: last }).success).toBe(true);
  expect(planningScopeSchema.safeParse({ ...log, to: outside }).success).toBe(false);
});
it.each([
  ['month', 1],
  ['week', 0],
  ['week', 1],
] as const)('scans a long history without splitting a %s (week start %s)', (period, start) => {
  const from = '2016-02-29',
    to = '2026-04-04';
  const first = summaryWindow(from, to, period, start);
  expect(first.next).toBeTruthy();
  expect([
    ...historyPeriods(from, first.to, period, start),
    ...historyPeriods(first.next!, to, period, start),
  ]).toEqual(historyPeriods(from, to, period, start));
});
it('clips month and chosen week boundaries, including leap days', () => {
  expect(historyPeriods('2024-02-28', '2024-03-02', 'month', 1)).toMatchObject([
    { from: '2024-02-28', to: '2024-02-29', calendarDays: 2, partial: true },
    { from: '2024-03-01', to: '2024-03-02', calendarDays: 2, partial: true },
  ]);
  expect(historyPeriods('2024-01-07', '2024-01-08', 'week', 0)).toHaveLength(1);
  expect(historyPeriods('2024-01-07', '2024-01-08', 'week', 1)).toHaveLength(2);
});
it('keeps known zero, corrections to unknown and source ambiguity distinct', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  for (const [id, source, value, revision] of [
    ['a', 'a', 50, 1],
    ['b', 'a', null, 2],
    ['c', 'b', 60, 1],
  ] as const)
    aggregate.ingest({
      category: 'health',
      id,
      date: '2024-01-01',
      data: { source, value, revision, metric: 'hrvMilliseconds' },
    });
  aggregate.ingest({
    category: 'health',
    id: 'd',
    date: '2024-01-02',
    data: { source: 'a', value: 0, revision: 1, metric: 'hrvMilliseconds' },
  });
  const a = aggregate
    .finish()
    .find((r) => r.category === 'health' && r.source === 'a' && r.metric === 'hrvMilliseconds')!;
  expect(a).toMatchObject({
    mean: 0,
    contributingDays: 1,
    unknownDays: 1,
    missingDays: 30,
    count: 3,
  });
});
it('does not count a linked workout twice and uses actual dates', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  aggregate.ingest({
    category: 'activities',
    id: 'a',
    date: '2024-01-02',
    data: { sport: 'running', durationSeconds: 100, distanceMeters: null, elevationMeters: 0 },
  });
  aggregate.ingest({
    category: 'workouts',
    id: 'b',
    date: '2024-01-01',
    data: {
      sport: 'running',
      scheduledDate: '2024-01-01',
      performedDate: '2024-01-02',
      completionStatus: 'completed',
      completionSource: 'garmin',
      durationSeconds: 200,
      actualDurationSeconds: 100,
    },
  });
  const rows = aggregate.finish();
  expect(rows.find((r) => r.category === 'actual')).toMatchObject({
    count: 1,
    durationSeconds: { value: 100, knownCount: 1 },
    distanceMeters: { value: null, missingCount: 1 },
  });
  expect(rows.find((r) => r.category === 'planned')).toMatchObject({
    count: 1,
    durationSeconds: { value: 200 },
  });
});
it('adds the elevation gain of a manual completion to the actual totals and keeps unknown ones missing', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  const manualRun = (id: string, date: string, elevation: Record<string, number>) =>
    aggregate.ingest({
      category: 'workouts',
      id,
      date,
      data: {
        sport: 'running',
        scheduledDate: date,
        performedDate: date,
        completionStatus: 'completed',
        completionSource: 'manual',
        elevationMeters: 900,
        actualDurationSeconds: 100,
        ...elevation,
      },
    });
  manualRun('a', '2024-01-02', { actualElevationGainMeters: 600 });
  manualRun('b', '2024-01-03', { actualElevationGainMeters: 0 });
  manualRun('c', '2024-01-04', {});
  expect(aggregate.finish().find((r) => r.category === 'actual')).toMatchObject({
    count: 3,
    elevationMeters: { value: 600, knownCount: 2, missingCount: 1 },
  });
});
it('hides the elevation gain of a completion performed outside the granted dates', () => {
  const record = (performedDate: string) =>
    sanitizeHistoryRecord(
      historicalRecord('workouts', 'w', performedDate, {
        performedDate,
        completionStatus: 'completed',
        completionSource: 'manual',
        actualElevationGainMeters: 600,
      }),
      scope,
    );
  expect(record('2024-01-10').data).toMatchObject({ actualElevationGainMeters: 600 });
  expect(record('2023-12-10').data).not.toHaveProperty('actualElevationGainMeters');
});
it.each(['garmin', 'coros'])(
  'hides what a %s recording measured from a grant without activities',
  (completionSource) => {
    const read = (categories: HistoryScope['categories']) =>
      sanitizeHistoryRecord(
        historicalRecord('workouts', 'w', '2024-01-10', {
          performedDate: '2024-01-10',
          completionStatus: 'completed',
          completionSource,
          activityId: 'a',
          actualDurationSeconds: 100,
          actualDistanceMeters: 1000,
        }),
        { ...scope, categories },
      ).data;
    const measured = { activityId: 'a', actualDurationSeconds: 100, actualDistanceMeters: 1000 };
    expect(read(['training', 'activities'])).toMatchObject(measured);
    const hidden = read(['training']);
    expect(hidden).toMatchObject({ completionStatus: 'completed', completionSource });
    for (const field of Object.keys(measured)) expect(hidden).not.toHaveProperty(field);
  },
);
it('allows 1500 agent commands while manual commands remain capped at 200', () => {
  const commands = Array.from({ length: 1500 }, () => ({
    action: 'plan.create',
    values: { title: 'Synthetic', startDate: '2027-01-01' },
  }));
  expect(agentCommandsSchema.safeParse(commands).success).toBe(true);
  expect(agentCommandsSchema.safeParse([...commands, commands[0]]).success).toBe(false);
  expect(commandsSchema.safeParse(commands).success).toBe(false);
});
it('unions overlapping scan windows without confusing scans with measurement days', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  for (const [id, from, to] of [
    ['a', '2023-12-01', '2024-01-20'],
    ['b', '2024-01-10', '2024-02-10'],
  ])
    aggregate.ingest({
      category: 'coverage',
      id: id!,
      date: '2024-01-01',
      data: {
        stream: 'sleep',
        from: from!,
        to: to!,
        scanState: 'scanned',
        hasCompletedScan: true,
      },
    });
  const rows = aggregate.finish();
  expect(rows.find((r) => r.category === 'coverage' && r.source === 'sleep')).toMatchObject({
    count: 2,
    scannedDays: 31,
    unscannedDays: 0,
  });
  expect(
    rows.find((r) => r.category === 'health' && r.metric === 'sleepDurationSeconds'),
  ).toMatchObject({ contributingDays: 0, missingDays: 31, mean: null });
});
it('keeps an explicitly unscanned window unknown', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  aggregate.ingest({
    category: 'coverage',
    id: 'synthetic-unscanned',
    date: q.from,
    data: {
      stream: 'sleep',
      from: q.from,
      to: q.to,
      scanState: 'in-progress',
      hasCompletedScan: false,
    },
  });
  expect(
    aggregate.finish().find((row) => row.category === 'coverage' && row.source === 'sleep'),
  ).toMatchObject({ scannedDays: 0, unscannedDays: 31 });
});
it('retains source-stream distinctions within an account and exposes unsupported metrics', () => {
  const aggregate = historySummaryAccumulator(scope, q);
  for (const [id, sourceStream, value, metric] of [
    ['a', 'daily', 50, 'restingHeartRateBpm'],
    ['b', 'sleep', 60, 'restingHeartRateBpm'],
    ['c', 'legacy', 123, 'legacyUnknownMetric'],
  ] as const)
    aggregate.ingest({
      category: 'health',
      id,
      date: '2024-01-01',
      data: { source: 'same-account', sourceStream, value, metric, revision: 1 },
    });
  const rows = aggregate.finish();
  const heartRate = rows.filter((r) => r.metric === 'restingHeartRateBpm' && r.contributingDays);
  expect(heartRate).toHaveLength(2);
  expect(heartRate.map((r) => r.mean).sort()).toEqual([50, 60]);
  expect(heartRate.every((r) => r.ambiguousDays === 1)).toBe(true);
  const unsupported = rows.find((r) => r.metric === 'legacyUnknownMetric')!;
  expect(unsupported).toMatchObject({
    count: 1,
    unsupportedRecords: 1,
    contributingDays: 0,
    mean: null,
    unit: 'unknown',
  });
  expect(unsupported.detailReferences![0]).toMatchObject({
    category: 'health',
    from: '2024-01-01',
    to: '2024-01-31',
  });
  expect(unsupported.detailReferences![0]!.metric).toBeUndefined();
});

it('keeps older workout dates, feedback and injury progress in open history without private notes', () => {
  const shared: HistoryScope = {
    ...scope,
    from: null,
    categories: ['training', 'context'],
    includeFollowUp: true,
  };
  const scheduledDate = '2012-02-28';
  const performedDate = '2012-02-29';
  const feedback = { discomfort: 'mild' };
  const workout = historicalRecord('workouts', 'w', performedDate, {
    scheduledDate,
    performedDate,
    feedback,
    notes: 'Private plan',
    completionNotes: 'Private log',
  });
  const visible = sanitizeHistoryRecord(workout, shared).data;
  expect(visible).toMatchObject({ scheduledDate, performedDate, feedback });
  expect(visible).not.toHaveProperty('notes');
  expect(visible).not.toHaveProperty('completionNotes');

  const point = {
    id: '00000000-0000-4000-8000-000000000001',
    date: performedDate,
    status: 'improving',
  };
  const injury = historicalRecord('injuries', 'i', scheduledDate, {
    from: scheduledDate,
    to: '2024-02-01',
    notes: 'Private injury',
    progress: [
      { ...point, notes: 'Private progress' },
      { ...point, id: '00000000-0000-4000-8000-000000000002', date: '2024-02-01' },
    ],
  });
  const result = sanitizeHistoryRecord(injury, shared).data;
  expect(result).toHaveProperty('progress', [point]);
  expect(result).not.toHaveProperty('notes');
});

it('filters progress by date and checks notes and follow-up separately', () => {
  const shared: HistoryScope = { ...scope, categories: ['context'], includeFollowUp: true };
  const point = (day: string, date: string) => ({
    id: '00000000-0000-4000-8000-00000000000' + day,
    date,
    status: 'improving',
  });
  const inside = point('2', scope.from);
  const data = historicalRecord('injuries', 'i', scope.from, {
    from: scope.from,
    to: scope.to,
    progress: [point('1', '2023-12-31'), { ...inside, notes: 'Private' }, point('3', '2024-02-01')],
  });
  expect(sanitizeHistoryRecord(data, shared).data).toHaveProperty('progress', [inside]);
  expect(sanitizeHistoryRecord(data, { ...shared, includeNotes: true }).data).toHaveProperty(
    'progress',
    [{ ...inside, notes: 'Private' }],
  );
  expect(
    sanitizeHistoryRecord(data, { ...shared, includeFollowUp: false, includeNotes: true }).data,
  ).not.toHaveProperty('progress');
});

it('requires a shared performed date for feedback and context access for its injury reference', () => {
  const shared: HistoryScope = {
    ...scope,
    categories: ['training', 'context'],
    includeFollowUp: true,
  };
  const feedback = { discomfort: 'mild', injuryId: '00000000-0000-4000-8000-000000000001' };
  const read = (access: HistoryScope, performedDate = scope.to) =>
    sanitizeHistoryRecord(
      historicalRecord('workouts', 'w', scope.from, {
        scheduledDate: scope.from,
        performedDate,
        feedback,
      }),
      access,
    ).data;
  expect(read(shared)).toMatchObject({ feedback });
  expect(read({ ...scope, includeFollowUp: true })).toHaveProperty('feedback', {
    discomfort: 'mild',
  });
  expect(read({ ...shared, includeFollowUp: false })).not.toHaveProperty('feedback');
  expect(read(shared, '2024-02-01')).not.toHaveProperty('feedback');
});
