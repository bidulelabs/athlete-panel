import {
  activitySchema,
  emptyWorkspace,
  workoutSchema,
  type Workout,
} from '@athlete-panel/contracts';
import type { GarminMatchEvidence, GarminMatchTarget } from '../../plugins/training/garmin-matches';
import { historyId } from './historical';

export const running = { sport: 'running', sportSubgroup: null };
export const matchWeek = '2026-10-05';

const activity = (
  n: number,
  title: string,
  date: string,
  clock: string,
  minutes: number,
  distanceMeters: number,
  elevationMeters: number | null,
) =>
  activitySchema.parse({
    id: historyId(5590 + n),
    revision: 2,
    provider: 'garmin',
    externalId: 'synthetic-run-' + n,
    title,
    ...running,
    sportResolution: 'resolved',
    startedAt: `${date}T${clock}:00Z`,
    localDate: date,
    dateSource: 'provider',
    durationSeconds: minutes * 60,
    distanceMeters,
    elevationMeters,
    averageHeartRateBpm: null,
  });

const workout = (
  n: number,
  title: string,
  date: string,
  minutes: number,
  distanceMeters: number,
  extra: Partial<Workout> = {},
) =>
  workoutSchema.parse({
    id: historyId(55900 + n),
    revision: 3,
    title,
    ...running,
    schedule: { kind: 'independent', date },
    durationSeconds: minutes * 60,
    distanceMeters,
    ...extra,
  });

export function garminMatchFixture() {
  const state = emptyWorkspace();
  const thursday = '2026-10-08';
  const saturday = '2026-10-10';
  const canal = activity(1, 'Canal path', matchWeek, '05:08', 46, 7600, 32);
  const river = activity(2, 'River path', thursday, '05:12', 42, 6800, 28);
  const town = activity(3, 'Town loop', thursday, '16:06', 41, 6600, 0);
  const park = activity(4, 'Park loop', saturday, '07:02', 30, 5000, null);
  state.activities = [canal, river, town, park];

  const easy = workout(1, 'Easy miles', matchWeek, 45, 7500, {
    plannedElevationGainMeters: 30,
    completion: {
      source: 'manual',
      activityId: null,
      status: 'completed',
      performedDate: matchWeek,
      durationSeconds: 2700,
      distanceMeters: 7500,
      elevationGainMeters: 30,
      rpe: 3,
      reason: '',
    },
  });
  const steady = workout(2, 'Steady run', thursday, 60, 10000, {
    sportSubgroup: 'trail_running',
    plannedElevationGainMeters: 160,
    completion: {
      source: 'manual',
      activityId: null,
      status: 'partial',
      performedDate: thursday,
      durationSeconds: 2400,
      distanceMeters: 6500,
      elevationGainMeters: 25,
      rpe: 4,
      reason: 'Shortened for a meeting',
      notes: 'Stayed on the flat river path.',
      feedback: { feeling: 'as expected', discomfort: 'none' },
    },
  });
  const jog = workout(3, 'Easy jog', saturday, 30, 5000, { plannedElevationGainMeters: 20 });
  const linked = workout(4, 'Saturday 5K', saturday, 30, 5000, {
    order: 2,
    completion: {
      source: 'garmin',
      status: 'completed',
      activityId: park.id,
      performedDate: saturday,
      durationSeconds: 1800,
      distanceMeters: 5000,
      rpe: null,
      reason: '',
    },
  });
  state.workouts = [easy, steady, jog, linked];
  const evidence: GarminMatchEvidence = {
    workouts: state.workouts,
    plans: state.plans,
    activities: state.activities,
    occupiedActivityIds: new Set(),
    from: matchWeek,
    to: '2026-10-11',
    today: '2026-10-12',
  };
  const target = ({ id, revision }: Workout): GarminMatchTarget => ({
    workoutId: id,
    expectedRevision: revision,
  });
  return { state, evidence, target, easy, steady, jog, linked, canal, river, town, park };
}
