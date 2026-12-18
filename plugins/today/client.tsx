'use client';

import { ExtensionSlot, localDate, PageHeader, type PluginPageProps } from '@athlete-panel/ui';
import { scheduledWorkouts, WorkoutCard } from '../calendar/public/client';
import { todayHeadline } from './headline';
import './today.css';

export default function TodayPage({ data }: PluginPageProps) {
  const today = localDate(new Date(), data.profile?.timezone);
  const workouts = scheduledWorkouts(data, today);
  return (
    <div className="today-page">
      <PageHeader title="Today" />
      <h2 className="today-headline">{todayHeadline(today, workouts)}</h2>
      <div className="today-facts">
        <ExtensionSlot kind="dashboard" />
      </div>
      {workouts.length > 0 && (
        <section className="today-workouts" aria-labelledby="today-workouts-title">
          <h2 id="today-workouts-title">Workouts</h2>
          {workouts.map((workout) => (
            <WorkoutCard
              key={workout.id}
              workout={workout}
              plannedDate={today}
              units={data.profile?.units}
              onClick={() =>
                window.location.assign(`/calendar?date=${today}&workout=${workout.id}`)
              }
            />
          ))}
        </section>
      )}
    </div>
  );
}
