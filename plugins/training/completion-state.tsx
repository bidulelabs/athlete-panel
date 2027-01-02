'use client';

import {
  activityProviderLabel,
  isRest,
  type Workout,
  type WorkoutFeedback,
} from '@athlete-panel/contracts';
import { dateLabel, duration, useWorkspace } from '@athlete-panel/ui';
import { Circle, CircleCheck, CircleDashed, CircleMinus, Link2, Pause } from 'lucide-react';
import type { ReviewStatus } from './workout-review';
import './completion-state.css';
import { describeLimiters } from './reported-feedback';

export function FeedbackSummary({ feedback }: { feedback: WorkoutFeedback }) {
  const { data } = useWorkspace();
  const injury = data.injuries.find((i) => i.id === feedback.injuryId);
  const affected = injury
    ? `${injury.bodyPart} · ${dateLabel(injury.startDate)}`
    : feedback.injuryId
      ? 'Previous injury'
      : undefined;
  return [
    feedback.feeling && 'Feeling · ' + feedback.feeling,
    feedback.discomfort && 'Discomfort · ' + feedback.discomfort,
    feedback.area !== injury?.bodyPart && feedback.area,
    affected,
    feedback.limiters && 'What limited you · ' + describeLimiters(feedback.limiters),
    feedback.limiterNote && 'Private note · ' + feedback.limiterNote,
  ]
    .filter(Boolean)
    .join(' / ');
}

export function completionDuration(seconds: number | null | undefined) {
  if (seconds != null && seconds > 0 && seconds < 60)
    return seconds < 1 ? '<1s' : `${Math.round(seconds)}s`;
  if (seconds != null && seconds >= 60 && seconds % 60 && Number.isInteger(seconds))
    return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
  return duration(seconds);
}

export function WorkoutStatus({ workout }: { workout: Workout }) {
  const status = isRest(workout) ? 'rest' : (workout.completion?.status ?? 'planned');
  return <WorkoutStatusBadge status={status} />;
}

export function WorkoutStatusBadge({ status }: { status: ReviewStatus }) {
  const Icon = {
    rest: Pause,
    planned: Circle,
    completed: CircleCheck,
    partial: CircleDashed,
    skipped: CircleMinus,
  }[status];
  return (
    <span className={`workout-status workout-status-${status}`}>
      <Icon size={15} aria-hidden="true" />
      {status[0]!.toUpperCase() + status.slice(1)}
    </span>
  );
}

export function WorkoutSource({ workout }: { workout: Pick<Workout, 'completion'> }) {
  if (!workout.completion || workout.completion.status === 'skipped') return null;
  return (
    <span className="workout-source">
      {workout.completion.source !== 'manual' ? (
        <>
          <Link2 size={14} aria-hidden="true" />
          {activityProviderLabel(workout.completion.source)} linked
        </>
      ) : (
        'Logged manually'
      )}
    </span>
  );
}
