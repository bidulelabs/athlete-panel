'use client';

import { useState } from 'react';
import type { Workout } from '@athlete-panel/contracts';
import { Button, dateLabel } from '@athlete-panel/ui';
import { reviewWorkout } from '../training/public/shared';
import { MarkCompletedButton, plannedSummary, WorkoutStatusBadge } from '../training/public/client';
import './today-banner.css';

export function TodayBanner({
  today,
  workouts,
  units,
  onOpenSession,
}: {
  today: string;
  workouts: Workout[];
  units: 'metric' | 'imperial';
  onOpenSession: (id: string) => void;
}) {
  const [announcement, setAnnouncement] = useState('');
  if (!workouts.length) return null;
  const dateText = `Today, ${dateLabel(today, { weekday: 'long', day: 'numeric', month: 'long' })}`;
  return (
    <section className="calendar-today-banner" aria-label="Today's sessions">
      {workouts.map((workout) => {
        const { totals, overview } = plannedSummary(reviewWorkout(workout), units);
        return (
          <div
            key={workout.id}
            role="group"
            aria-label={workout.title}
            className="calendar-today-session"
            data-today-workout={workout.id}
          >
            <div className="calendar-today-copy">
              <p className="calendar-today-date">{dateText}</p>
              <h2>{workout.title}</h2>
              {(totals.length > 0 || overview) && (
                <p className="calendar-today-facts">
                  {totals.length > 0 && <strong>{totals.join(' · ')}</strong>}
                  {totals.length > 0 && overview && ' · '}
                  {overview}
                </p>
              )}
            </div>
            <div className="calendar-today-actions">
              {workout.completion ? (
                <Button
                  variant="outline"
                  disabled
                  className="calendar-today-action calendar-today-recorded"
                >
                  <WorkoutStatusBadge status={workout.completion.status} />
                </Button>
              ) : (
                <MarkCompletedButton
                  workout={workout}
                  variant="default"
                  className="calendar-today-action"
                  onMarked={() => setAnnouncement(`${workout.title} marked completed`)}
                />
              )}
              <Button
                variant="outline"
                className="calendar-today-action"
                aria-label={`Open session: ${workout.title}`}
                onClick={() => onOpenSession(workout.id)}
              >
                Open session
              </Button>
            </div>
          </div>
        );
      })}
      <span role="status" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </section>
  );
}
