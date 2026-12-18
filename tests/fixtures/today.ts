import { addDays } from '../../plugins/training/dates';
import { health } from './calendar';
import {
  chartsToday,
  manuallyCompletedWorkout,
  nightsWorkspace,
  plannedWorkout,
  trainingEvent,
  trainingLoadWorkspace,
} from './charts';

export const todayDate = chartsToday;

export function todayWorkspace() {
  const data = trainingLoadWorkspace();
  data.health = nightsWorkspace().health;
  for (let night = 0; night < 30; night++)
    data.health.push(
      health(
        5000 + night,
        addDays(todayDate, -night),
        'sleepDurationSeconds',
        night === 0 ? 7.5 * 3600 : 7 * 3600 + (night % 4) * 900,
      ),
    );
  data.events = [
    trainingEvent(310, '2030-04-14', 'Spring trail 50 km'),
    trainingEvent(311, '2030-02-04', 'Winter 10 km'),
    trainingEvent(312, '2030-01-10', 'Past race'),
  ];
  data.workouts = [
    plannedWorkout(400, todayDate, 3600),
    manuallyCompletedWorkout(401, todayDate, todayDate, 2700),
  ];
  data.workouts[0]!.title = 'Easy run';
  data.workouts[1]!.title = 'Hill repeats';
  return data;
}

export function todayWorkspaceWithoutData() {
  const data = todayWorkspace();
  data.health = [];
  data.activities = [];
  data.events = [];
  data.workouts = [];
  data.profile = { ...data.profile!, restingHeartRateBpm: null, maxHeartRateBpm: null };
  return data;
}
