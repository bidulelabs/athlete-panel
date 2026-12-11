import {
  activitySchema,
  emptyRaceReviewFields,
  emptyWorkspace,
  eventSchema,
  raceReviewSchema,
  workoutSchema,
  type WorkspaceState,
} from '@athlete-panel/contracts';

export const recapId = (value: number) =>
  `21000000-0000-4000-8000-${String(value).padStart(12, '0')}`;

type RecapActivity = {
  date: string;
  minutes: number | null;
  sport?: string;
  kilometers?: number | null;
  climbMeters?: number | null;
  title?: string;
  sportResolution?: 'resolved' | 'unresolved';
};
export function recapActivity(
  id: number,
  {
    date,
    minutes,
    sport = 'running',
    kilometers = null,
    climbMeters = null,
    title = 'Synthetic outing',
    sportResolution = 'resolved',
  }: RecapActivity,
) {
  return activitySchema.parse({
    id: recapId(id),
    revision: 1,
    provider: 'garmin',
    externalId: `synthetic-recap-${id}`,
    title,
    sport,
    sportResolution,
    startedAt: `${date}T07:00:00Z`,
    localDate: date,
    dateSource: 'provider',
    durationSeconds: minutes === null ? null : minutes * 60,
    distanceMeters: kilometers === null ? null : kilometers * 1000,
    elevationMeters: climbMeters,
    averageHeartRateBpm: null,
  });
}

export function recapManualWorkout(
  id: number,
  {
    date,
    minutes,
    sport = 'fitness_equipment',
    kilometers = null,
    climbMeters = null,
  }: {
    date: string;
    minutes: number;
    sport?: string;
    kilometers?: number | null;
    climbMeters?: number | null;
  },
) {
  return workoutSchema.parse({
    id: recapId(id),
    revision: 1,
    title: 'Synthetic logged session',
    sport,
    schedule: { kind: 'independent', date },
    completion: {
      status: 'completed',
      source: 'manual',
      activityId: null,
      performedDate: date,
      durationSeconds: minutes * 60,
      distanceMeters: kilometers === null ? null : kilometers * 1000,
      ...(climbMeters === null ? {} : { elevationGainMeters: climbMeters }),
    },
  });
}

export function recapLinkedWorkout(id: number, activityId: number, date: string) {
  return workoutSchema.parse({
    id: recapId(id),
    revision: 1,
    title: 'Synthetic planned run',
    sport: 'running',
    schedule: { kind: 'independent', date },
    completion: {
      status: 'completed',
      source: 'garmin',
      activityId: recapId(activityId),
      performedDate: date,
      durationSeconds: 3600,
      distanceMeters: 10000,
      linkMethod: 'manual',
    },
  });
}

export const recapRace = (id: number, date: string, title: string) =>
  eventSchema.parse({ id: recapId(id), revision: 1, title, date, kind: 'race' });

export function recapRaceReview(
  id: number,
  eventId: number,
  raceDate: string,
  outcome: 'finished' | 'stoppedAtStation' | null,
  result: { seconds: number; kilometers: number; climbMeters: number } | null,
) {
  return raceReviewSchema.parse({
    id: recapId(id),
    revision: 1,
    eventId: recapId(eventId),
    raceDate,
    timezone: 'Europe/Paris',
    planned: null,
    ...emptyRaceReviewFields,
    outcome,
    activity: result && {
      id: recapId(id + 1000),
      startedAt: `${raceDate}T07:00:00Z`,
      durationSeconds: result.seconds,
      distanceMeters: result.kilometers * 1000,
      elevationGainMeters: result.climbMeters,
      averageHeartRate: null,
    },
  });
}

export function recapWorkspace(parts: Partial<WorkspaceState>): WorkspaceState {
  return { ...emptyWorkspace(), ...parts };
}

export const recapExampleYear = 2030;
export function recapExampleRecords() {
  return {
    activities: [
      recapActivity(101, { date: '2029-02-10', minutes: 60, kilometers: 10, climbMeters: 100 }),
      recapActivity(102, { date: '2029-03-12', minutes: 60, kilometers: 10, climbMeters: 100 }),
      recapActivity(103, {
        date: '2029-05-05',
        minutes: 180,
        sport: 'cycling',
        kilometers: 70,
        climbMeters: 3800,
      }),
      recapActivity(111, {
        date: '2030-03-02',
        minutes: 60,
        kilometers: 10,
        climbMeters: 200,
        title: 'Synthetic tempo',
      }),
      recapActivity(112, { date: '2030-03-03', minutes: 30, kilometers: 5 }),
      recapActivity(113, {
        date: '2030-03-04',
        minutes: 90,
        sport: 'cycling',
        kilometers: 40,
        climbMeters: 600,
        title: 'Synthetic long ride',
      }),
      recapActivity(114, {
        date: '2030-06-15',
        minutes: 291,
        kilometers: 42.2,
        climbMeters: 2310,
        title: 'Synthetic trail 42',
      }),
      recapActivity(115, {
        date: '2030-11-02',
        minutes: 120,
        sport: 'hiking',
        kilometers: 8,
        climbMeters: 400,
        title: 'Synthetic hike',
      }),
    ],
    workouts: [
      recapManualWorkout(121, { date: '2029-07-07', minutes: 60 }),
      recapManualWorkout(122, { date: '2030-12-11', minutes: 45 }),
    ],
    events: [
      recapRace(131, '2029-06-01', 'Synthetic race of the year before'),
      recapRace(132, '2030-06-15', 'Synthetic trail 42'),
      recapRace(133, '2030-10-05', 'Synthetic ultra'),
    ],
    raceReviews: [
      recapRaceReview(141, 132, '2030-06-15', 'finished', {
        seconds: 17460,
        kilometers: 42.2,
        climbMeters: 2310,
      }),
    ],
  };
}
