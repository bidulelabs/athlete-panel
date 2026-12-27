'use client';

import type { ReactNode } from 'react';
import { AttachedFiles } from './file-viewer';
import type { Attachment, Completion } from '@athlete-panel/contracts';
import { ChevronRight, X } from 'lucide-react';
import {
  Button,
  dateLabel,
  distance,
  duration,
  elevation,
  MarkdownContent,
  SportIcon,
} from '@athlete-panel/ui';
import { WorkoutStatusBadge } from './completion-state';
import { ExercisePrescription } from './exercises';
import { InspectorPanel } from './inspector-panel';
import { prescriptionPreview, WorkoutPrescription } from './prescription';
import type { WorkoutReview } from './workout-review';

function plannedSummary(workout: WorkoutReview, units: 'metric' | 'imperial') {
  const totals = [
    workout.durationSeconds == null ? null : duration(workout.durationSeconds),
    workout.distanceMeters == null ? null : distance(workout.distanceMeters, units),
    workout.elevationMeters == null
      ? null
      : `${elevation(workout.elevationMeters, units)} climbing`,
  ].filter(Boolean);
  const count = workout.exercises.length;
  const overview = [
    prescriptionPreview(workout.steps, units),
    count ? `${count} ${count === 1 ? 'exercise' : 'exercises'}` : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return { totals, overview };
}

export function WorkoutReviewPanel({
  historyEnabled,
  logSet,
  attachments = [],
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
  historyEnabled?: boolean;
  logSet?: (id: string) => void;
  attachments?: Attachment[];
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
  const rest = workout.status === 'rest';
  const { totals, overview } = plannedSummary(workout, units);
  return (
    <InspectorPanel onClose={onClose} alwaysOverlay={alwaysOverlay} deferResize={deferResize}>
      <div className="inspector-head">
        <div className="inspector-identity">
          {!rest && <SportIcon sport={workout.sportKey} size={17} />}
          <span>{rest ? 'Rest day' : workout.sport}</span>
          <span>
            {date
              ? dateLabel(date, { weekday: 'short', day: 'numeric', month: 'short' })
              : 'Undated plan'}
          </span>
        </div>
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
      <h2>{workout.title}</h2>
      {!rest && (
        <>
          <div className="inspector-subtitle">
            <span>
              Planned
              {totals.length > 0 && (
                <>
                  {' '}
                  <strong>{totals.join(' · ')}</strong>
                </>
              )}
            </span>
            {(activityLinked || (!completionSection && workout.status !== 'planned')) && (
              <WorkoutStatusBadge status={workout.status} />
            )}
          </div>
          {workout.location && (
            <p className="inspector-overview">Training location · {workout.location}</p>
          )}
          {overview && <p className="inspector-overview">{overview}</p>}
        </>
      )}
      {completionSection}
      {attachments.some((l) => !l.exerciseId) && (
        <section className="inspector-section">
          <h3>Workout files</h3>
          <AttachedFiles links={attachments.filter((l) => !l.exerciseId)} />
        </section>
      )}
      <ExercisePrescription
        history={
          historyEnabled
            ? { workoutId: workout.id, date: completion?.performedDate ?? date }
            : undefined
        }
        logSet={logSet}
        attachments={attachments}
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
      {plan && (
        <div className="inspector-plan">
          <a href={plan.href} aria-label={plan.title}>
            <span>
              Part of <span>{plan.title}</span>
            </span>
            <ChevronRight size={16} aria-hidden="true" />
          </a>
        </div>
      )}
      {children}
    </InspectorPanel>
  );
}
