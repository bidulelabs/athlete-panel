import { expect, it } from 'vitest';
import { emptyWorkspace, historicalRecord, type HistoryScope } from '@athlete-panel/contracts';
import { loadPeriod, periodChange, profileRange } from '../../plugins/training/multisport';
import {
  plannedWeekChange,
  reviewTrainingWeek,
  reviewWindow,
} from '../../plugins/training/weekly-review';
import { sessionLoad } from '../../plugins/charts/training-load';
import { plannedWorkout } from '../fixtures/charts';
const scope: HistoryScope = {
  weekStartsOn: 1,
  from: '2026-02-16',
  to: '2026-02-22',
  categories: ['training', 'activities'],
  includeNotes: false,
};
const range = reviewWindow(scope.from!, scope)!;
const row = (sport: string, durationSeconds: number | null, other: Record<string, unknown> = {}) =>
  historicalRecord('activities', sport, range.from, {
    sport,
    durationSeconds,
    provider: 'garmin',
    revision: 2,
    ...other,
  });
const hr = { restingHeartRateBpm: 47, maxHeartRateBpm: 196 };
function period(
  activities: ReturnType<typeof row>[],
  workouts: ReturnType<typeof historicalRecord<'workouts'>>[] = [],
) {
  const facts = reviewTrainingWeek(range, scope.to, scope, workouts, activities);
  return loadPeriod({ facts, workouts, activities }, scope, hr);
}
it('orders proposed substitutions by sport and subgroup regardless of workout order', () => {
  const skiing = {
    ...plannedWorkout(1, range.from, 3600),
    sport: 'winter_sports',
    sportSubgroup: 'cross_country_skiing_ws',
  };
  const winter = {
    ...plannedWorkout(2, range.from, 1800),
    sport: 'winter_sports',
    sportSubgroup: null,
  };
  const run = plannedWorkout(3, range.from, 2700);
  const touring = { ...run, sport: 'winter_sports', sportSubgroup: 'backcountry_skiing' };
  const before = { ...emptyWorkspace(), workouts: [skiing, winter, run] };
  const after = { ...before, workouts: [skiing, winter, touring] };
  const change = plannedWeekChange(before, after, range);
  expect(
    change.sports.map(({ sport, sportSubgroup, now, afterProposal }) => [
      sport,
      sportSubgroup,
      now.sessions,
      afterProposal.sessions,
    ]),
  ).toEqual([
    ['running', null, 1, 0],
    ['winter_sports', null, 1, 1],
    ['winter_sports', 'backcountry_skiing', 0, 1],
    ['winter_sports', 'cross_country_skiing_ws', 1, 1],
  ]);
  expect(
    plannedWeekChange(
      { ...before, workouts: [...before.workouts].reverse() },
      { ...after, workouts: [...after.workouts].reverse() },
      range,
    ),
  ).toEqual(change);
});
it('keeps indoor cycling and runs in endurance time, with sport-specific distance and missing sensors', () => {
  const x = period([
    row('cycling', 7200, { subgroup: 'indoor_cycling', distanceMeters: null }),
    row('running', 3600, {
      distanceMeters: 10000,
      elevationLossMeters: 0,
      averageHeartRateBpm: 150,
    }),
  ]);
  expect(x).toMatchObject({
    sessions: 2,
    enduranceSeconds: { value: 10800 },
    runningSeconds: { value: 3600 },
    runningDescentMeters: { value: 0, knownCount: 1 },
    heartRateSessions: 1,
    estimatedTrimp: {
      value: sessionLoad({ averageHeartRateBpm: 150, durationSeconds: 3600 }, hr),
      missingCount: 1,
    },
  });
  expect(x.sports.find((s) => s.sport === 'cycling')?.actual.distanceMeters.value).toBeNull();
  expect(x.daysWithoutRecords).toHaveLength(6);
  expect(profileRange(null, scope)).toBeUndefined();
});
it('does not turn unresolved time, ski ascent or unknown descent into running measurements', () => {
  const x = period([
    row('winter_sports', 3600, { subgroup: 'backcountry_skiing', elevationMeters: 1000 }),
    row('running', 3600, { elevationMeters: 0 }),
    row('unknown', 1200, { sportResolution: 'unresolved' }),
  ]);
  expect(x).toMatchObject({
    sessions: 3,
    enduranceSeconds: { value: 7200 },
    runningSeconds: { value: 3600 },
    elevationMeters: { value: 1000, missingCount: 1 },
    runningDescentMeters: { value: null, missingCount: 1 },
  });
  expect(x.sports.find((s) => s.sport === 'running')?.actual.elevationMeters.value).toBe(0);
  expect(periodChange(x, x)).toMatchObject({
    elevationMeters: null,
    runningDescentMeters: null,
    runningSeconds: 0,
  });
});
it('counts one corrected recording, retains a possible manual duplicate and suppresses a misleading change', () => {
  const x = period(
    [
      row('running', 100, { elevationLossMeters: 123 }),
      row('running', 50, { revision: 1, elevationLossMeters: 99 }),
    ],
    [
      historicalRecord('workouts', 'manual', range.from, {
        sport: 'running',
        completionSource: 'manual',
        completionStatus: 'partial',
        performedDate: range.from,
        actualDurationSeconds: 0,
      }),
    ],
  );
  expect(x).toMatchObject({
    sessions: 2,
    enduranceSeconds: { value: 100 },
    runningDescentMeters: { value: 123 },
    possibleDuplicateWorkoutIds: ['manual'],
  });
  expect(periodChange(x, x).enduranceSeconds).toBeNull();
});
