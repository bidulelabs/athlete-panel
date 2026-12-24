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
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { repositories } from '../../instance/services';
import { addDays } from '../training/public/shared';
import { calendarTrainingSelection } from '../training/public/server';
import {
  countCyclingRides,
  powerProfileFrom,
  readPowerCurves,
} from '../activity-records/public/server';
import { historicalProfile } from '../athlete/public/server';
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
  'power-curve',
];

/**
 * The power the page may read: the cycling rides of the chosen period, as mean-maximal
 * tables. Raw samples are never read here, and the fit belongs to Activity Records.
 *
 * The profile FTP goes in for the same reason pacing passes it: where the fit is refused,
 * `powerProfileFrom` stands the typed FTP in for critical power and marks the model
 * `profile-ftp`, and the page says so. Withholding it here instead would leave this page
 * saying there is nothing to show while a pacing plan for the same athlete, from the same
 * tables, shows targets. Nothing here writes the FTP back.
 */
async function powerProfileInRange(tx: Transaction, range: { from: string; to: string }) {
  const [curves, rideCount, athlete, trainerRecording] = await Promise.all([
    readPowerCurves(tx, range),
    countCyclingRides(tx, range),
    historicalProfile(tx),
    readRuntimePluginEnabled('trainer-control', tx),
  ]);
  return powerProfileFrom({
    curves,
    rideCount,
    from: range.from,
    to: range.to,
    ftpWatts: athlete?.ftpWatts ?? null,
    trainerRecording,
  });
}

async function summary(body: unknown) {
  const input = chartsSummaryInputSchema.parse(body);
  const range = { from: input.weekStart, to: addDays(input.weekStart, input.weeks * 7 - 1) };
  const loadRange = { ...range, from: addDays(input.weekStart, 1 - chartsLongLoadAverageDays) };
  const nightRange = { ...range, from: addDays(input.weekStart, -chartsUsualRangeLookbackNights) };
  const sessionRange = input.template === 'estimated-training-load' ? loadRange : range;
  const loaded = await connection().begin(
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
      powerProfile: input.template === 'power-curve' ? await powerProfileInRange(tx, range) : null,
    }),
  );
  const { powerProfile, ...state } = loaded;
  return chartsSummary(state, input, powerProfile);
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
