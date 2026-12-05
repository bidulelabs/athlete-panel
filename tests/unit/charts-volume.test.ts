import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  chartsTemplates,
  chartsSummaryInputSchema,
  chartsSummarySchema,
  emptyWorkspace,
  workoutSchema,
} from '@athlete-panel/contracts';
import { chartsSummary } from '../../plugins/charts/summary';
import { activity, plannedWorkout, trainingEvent } from '../fixtures/charts';

const selection = { template: 'volume-and-climbing', weekStart: '2028-02-20', weeks: 3 } as const;
function fixture() {
  const state = emptyWorkspace();
  state.activities = [
    activitySchema.parse({
      ...activity(8001, '2028-02-20', 3600),
      distanceMeters: 1000,
      elevationMeters: 100,
    }),
    activitySchema.parse({
      ...activity(8002, '2028-02-27', 7200),
      distanceMeters: 9000,
      elevationMeters: 90,
    }),
    activitySchema.parse({
      ...activity(8003, '2028-02-29', 1800),
      sport: 'cycling',
      distanceMeters: 20000,
      elevationMeters: 200,
    }),
    activitySchema.parse({ ...activity(8004, '2028-02-29', null), distanceMeters: 1000 }),
    activitySchema.parse({
      ...activity(8005, '2028-03-01', 0),
      distanceMeters: 1000,
      elevationMeters: 0,
    }),
    activitySchema.parse({
      ...activity(8006, '2028-02-26', 600),
      sport: 'running',
      sportResolution: 'unresolved',
    }),
  ];
  state.workouts = [
    plannedWorkout(8101, '2028-02-20', 5400),
    workoutSchema.parse({ ...plannedWorkout(8102, '2028-02-29', 3600), sport: 'cycling' }),
  ];
  state.events = [trainingEvent(8201, '2028-02-29', 'Leap day race')];
  return state;
}

describe('chart volume summary', () => {
  it('returns the week dates for every template and volume only for volume and climbing', () => {
    for (const template of chartsTemplates) {
      const summary = chartsSummary(fixture(), { ...selection, template });
      expect(chartsSummarySchema.parse(summary)).toEqual(summary);
      expect(summary.weeks).toEqual([
        { weekStart: '2028-02-20' },
        { weekStart: '2028-02-27' },
        { weekStart: '2028-03-05' },
      ]);
      expect(summary.volume === null).toBe(template !== 'volume-and-climbing');
    }
  });

  it('counts every sport in each week, with the sessions missing a duration', () => {
    const summary = chartsSummary(fixture(), selection);
    const [first, second, third] = summary.volume!.buckets;
    expect(first!.plannedSeconds).toEqual({ value: 5400, knownCount: 1, missingCount: 0 });
    expect(first!.recordedSeconds).toEqual({ value: 4200, knownCount: 2, missingCount: 0 });
    expect(second!.plannedSeconds).toEqual({ value: 3600, knownCount: 1, missingCount: 0 });
    expect(second!.recordedSeconds).toEqual({ value: 9000, knownCount: 3, missingCount: 1 });
    expect(second!.recordedSecondsBySport.cycling.value).toBe(1800);
    expect(first!.recordedSecondsBySport.other.value).toBe(600);
    expect(third!.recordedSeconds).toEqual({ value: 0, knownCount: 0, missingCount: 0 });
    expect(summary.races).toHaveLength(1);
  });

  it('rejects the removed sport and grouping controls and an unknown template', () => {
    for (const extra of [
      { sports: ['running'] },
      { grouping: 'week' },
      { template: 'training-hours' },
    ])
      expect(chartsSummaryInputSchema.safeParse({ ...selection, ...extra }).success).toBe(false);
  });
});
