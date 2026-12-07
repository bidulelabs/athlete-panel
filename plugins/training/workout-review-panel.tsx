'use client';

import type { ReactNode } from 'react';
import type { Completion } from '@athlete-panel/contracts';
import { X } from 'lucide-react';
import {
  Button,
  dateLabel,
  distance,
  duration,
  MarkdownContent,
  SportIcon,
} from '@athlete-panel/ui';
import { WorkoutStatusBadge } from './completion-state';
import { ExercisePrescription } from './exercises';
import { InspectorPanel } from './inspector-panel';
import { WorkoutPrescription } from './prescription';
import type { WorkoutReview } from './workout-review';

export function WorkoutReviewPanel({
  workout,
  date,
  units,
  onClose,
  activityLinked,
  alwaysOverlay,
  deferResize,
  completion,
  completionSection,
  plan,
  children,
}: {
  workout: WorkoutReview;
  date: string | null;
  units: 'metric' | 'imperial';
  onClose: () => void;
  activityLinked?: boolean;
  alwaysOverlay?: boolean;
  deferResize?: boolean;
  completion?: Completion | null;
  completionSection?: ReactNode;
  plan?: { title: string; href: string };
  children?: ReactNode;
}) {
  return (
    <InspectorPanel onClose={onClose} alwaysOverlay={alwaysOverlay} deferResize={deferResize}>
      <div className="inspector-head">
        <span>
          {date
            ? dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })
            : 'Undated plan'}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="icon-button"
          onClick={onClose}
          aria-label="Close workout details"
        >
          <X size={18} />
        </Button>
      </div>
      {activityLinked ? (
        <div className="inspector-linked-identity">
          <span>
            <SportIcon sport={workout.sportKey} size={18} />
            {workout.sport}
          </span>
          <WorkoutStatusBadge status={workout.status} />
        </div>
      ) : (
        <div className="inspector-sport">
          <SportIcon sport={workout.sportKey} size={29} />
        </div>
      )}
      <h2>{workout.title}</h2>
      <div className="inspector-subtitle">
        {workout.status === 'rest' ? 'Rest day' : `Planned ${duration(workout.durationSeconds)}`}
        {!activityLinked && workout.status !== 'rest' && ` · ${workout.sport}`}
        {workout.distanceMeters != null ? ` · ${distance(workout.distanceMeters, units)}` : ''}
      </div>
      {plan && (
        <p className="inspector-plan">
          Part of <a href={plan.href}>{plan.title}</a>
        </p>
      )}
      {workout.elevationMeters != null && (
        <p>
          Elevation gain ·{' '}
          {Math.round(workout.elevationMeters * (units === 'imperial' ? 3.28084 : 1))}{' '}
          {units === 'imperial' ? 'ft' : 'm'}
        </p>
      )}
      {completionSection ??
        (workout.status !== 'rest' && (
          <div className="inspector-section">
            <h3>Completion</h3>
            <WorkoutStatusBadge status={workout.status} />
          </div>
        ))}
      <ExercisePrescription
        exercises={workout.exercises}
        completion={completion}
        imperial={units === 'imperial'}
      />
      {workout.steps.length > 0 && <WorkoutPrescription steps={workout.steps} units={units} />}
      {workout.notes && (
        <div className="inspector-section">
          <h3>Workout description</h3>
          <MarkdownContent source={workout.notes} />
        </div>
      )}
      {children}
    </InspectorPanel>
  );
}
