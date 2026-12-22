import {
  canLinkSport,
  type Activity,
  type EntityChange,
  type Workout,
} from '@athlete-panel/contracts';
import { fail } from './engine/errors';

/** Refresh a linked actual or return its planned session to planned. The caller audits removals. */
export function reconcileImportedCompletion(
  workout: Workout,
  activity: Activity | null,
): EntityChange | null {
  const completion = workout.completion;
  if (!completion?.activityId) return null;
  if (activity) {
    if (activity.id !== completion.activityId || !canLinkSport(workout, activity))
      fail('INVALID_LINK', 'The corrected activity needs a compatible planned workout.');
    if (
      completion.performedDate === activity.localDate &&
      completion.durationSeconds === activity.durationSeconds &&
      completion.distanceMeters === activity.distanceMeters
    )
      return null;
  }
  return {
    entity: 'workout',
    id: workout.id,
    before: workout,
    after: {
      ...workout,
      revision: workout.revision + 1,
      completion: activity
        ? {
            ...completion,
            performedDate: activity.localDate,
            durationSeconds: activity.durationSeconds,
            distanceMeters: activity.distanceMeters,
          }
        : null,
    },
  };
}

// A paired ride still has one completion. Preserve its log and only move the
// source pointer and the measurements owned by the recording.
export function relinkRide(
  workout: Workout,
  activity: Activity,
  method: 'manual' | 'automatic' | null = 'manual',
): EntityChange {
  const completion = workout.completion;
  if (!completion?.activityId || workout.sport !== 'cycling' || !canLinkSport(workout, activity))
    fail('INVALID_LINK', 'Choose a compatible cycling recording.');
  const { linkMethod: _priorMethod, ...log } = completion;
  return {
    entity: 'workout',
    id: workout.id,
    before: workout,
    after: {
      ...workout,
      revision: workout.revision + 1,
      completion: {
        ...log,
        source: activity.provider,
        activityId: activity.id,
        ...(method ? { linkMethod: method } : {}),
        performedDate: activity.localDate,
        durationSeconds: activity.durationSeconds,
        distanceMeters: activity.distanceMeters,
      },
    },
  };
}
