'use client';

import { useId, useState } from 'react';
import type { Workout } from '@athlete-panel/contracts';
import { Button, dateLabel } from '@athlete-panel/ui';
import { reviewWorkout } from '../training/public/shared';
import { MarkCompletedButton, plannedSummary, WorkoutStatusBadge } from '../training/public/client';
import './today-banner.css';

function TodaySession({
  workout,
  dateText,
  units,
  onOpenSession,
  onMarked,
}: {
  workout: Workout;
  dateText: string;
  units: 'metric' | 'imperial';
  onOpenSession: (id: string) => void;
  onMarked: (title: string) => void;
}) {
  const headingId = useId();
  const { totals, overview } = plannedSummary(reviewWorkout(workout), units);
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="calendar-today-session"
      data-today-workout={workout.id}
    >
      <div className="calendar-today-copy">
        <p className="calendar-today-date">{dateText}</p>
        <h2 id={headingId}>{workout.title}</h2>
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
            describedBy={headingId}
            className="calendar-today-action"
            onMarked={() => onMarked(workout.title)}
          />
        )}
        <Button
          variant="outline"
          className="calendar-today-action"
          aria-describedby={headingId}
          onClick={() => onOpenSession(workout.id)}
        >
          Open session
        </Button>
      </div>
    </div>
  );
}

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
      {workouts.map((workout) => (
        <TodaySession
          key={workout.id}
          workout={workout}
          dateText={dateText}
          units={units}
          onOpenSession={onOpenSession}
          onMarked={(title) => setAnnouncement(`${title} marked completed`)}
        />
      ))}
      <span role="status" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </section>
  );
}
