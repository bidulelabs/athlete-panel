import {
  chartsLongLoadAverageDays,
  chartsSummaryInputSchema,
  chartsUsualRangeLookbackNights,
  emptyWorkspace,
  type Activity,
  type ChartsSummaryInput,
  type HealthRecord,
  type Period,
  type Plan,
  type TrainingEvent,
  type Workout,
} from '@athlete-panel/contracts';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { connection, type Transaction } from '../../packages/host/src/db';
import { repositories } from '../../instance/services';
import { addDays } from '../training/public/shared';
import { calendarTrainingSelection } from '../training/public/server';
import { chartsSummary } from './summary';

async function plansAndWorkoutsInRange(tx: Transaction, range: { from: string; to: string }) {
  const { workout: workoutIds } = await calendarTrainingSelection(tx, range, [], false);
  return {
    plans: (await repositories.plan.list('plan', tx)) as Plan[],
    workouts: (await repositories.workout.select('workout', { ids: workoutIds }, tx)) as Workout[],
  };
}

const withoutWorkouts: ChartsSummaryInput['template'][] = [
  'resting-heart-rate-hrv',
  'weekly-heart-rate-zones',
];

async function summary(body: unknown) {
  const input = chartsSummaryInputSchema.parse(body);
  const range = { from: input.weekStart, to: addDays(input.weekStart, input.weeks * 7 - 1) };
  const loadRange = { ...range, from: addDays(input.weekStart, 1 - chartsLongLoadAverageDays) };
  const nightRange = { ...range, from: addDays(input.weekStart, -chartsUsualRangeLookbackNights) };
  const sessionRange = input.template === 'estimated-training-load' ? loadRange : range;
  const state = await connection().begin(
    'isolation level repeatable read read only',
    async (tx) => ({
      ...emptyWorkspace(),
      ...(withoutWorkouts.includes(input.template)
        ? {}
        : await plansAndWorkoutsInRange(tx, sessionRange)),
      events: (await repositories.event.list('event', tx)) as TrainingEvent[],
      periods: (await repositories.period.list('period', tx)) as Period[],
      activities: (await repositories.activity.select(
        'activity',
        { range: sessionRange },
        tx,
      )) as Activity[],
      health:
        input.template === 'resting-heart-rate-hrv'
          ? ((await repositories.health.select(
              'health',
              { range: nightRange },
              tx,
            )) as HealthRecord[])
          : [],
    }),
  );
  return chartsSummary(state, input);
}

export default { operations: { summary } } satisfies ServerPlugin;
