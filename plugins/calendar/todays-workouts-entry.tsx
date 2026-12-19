'use client';

import { localDate, type PluginPageProps } from '@athlete-panel/ui';
import { todaysWorkoutsFact } from './todays-workouts-fact';
import { scheduledWorkouts } from './workout-move';

export function TodaysWorkoutsEntry({ data }: PluginPageProps) {
  const today = localDate(new Date(), data.profile?.timezone);
  return todaysWorkoutsFact(scheduledWorkouts(data, today));
}
