import {
  chartsLongLoadAverageDays,
  chartsSummaryInputSchema,
  chartsYearRecapInputSchema,
  chartsUsualRangeLookbackNights,
  emptyWorkspace,
  type Activity,
  type ChartsSummaryInput,
  type HealthRecord,
  type Period,
  type Plan,
  type RaceReview,
  type TrainingEvent,
  type Workout,
} from '@athlete-panel/contracts';
import type { ServerPlugin } from '../../packages/plugin-sdk/src';
import { connection, type Transaction } from '../../packages/host/src/db';
import { repositories } from '../../instance/services';
import { addDays } from '../training/public/shared';
import { calendarTrainingSelection } from '../training/public/server';
import { chartsSummary } from './summary';
import { chartsYearRecap } from './year-recap';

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

async function yearRecap(body: unknown) {
  const input = chartsYearRecapInputSchema.parse(body);
  const range = { from: `${input.year - 1}-01-01`, to: input.lastDay };
  const state = await connection().begin(
    'isolation level repeatable read read only',
    async (tx) => ({
      ...emptyWorkspace(),
      ...(await plansAndWorkoutsInRange(tx, range)),
      events: (await repositories.event.list('event', tx)) as TrainingEvent[],
      raceReviews: (await repositories.raceReview.list('raceReview', tx)) as RaceReview[],
      activities: (await repositories.activity.select('activity', { range }, tx)) as Activity[],
    }),
  );
  return chartsYearRecap(state, input);
}

export default { operations: { summary, 'year-recap': yearRecap } } satisfies ServerPlugin;
