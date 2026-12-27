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

export function relinkRide(
  workout: Workout,
  activity: Activity,
  method: 'manual' | 'automatic' | null = 'manual',
): EntityChange {
  if (
    !workout.completion?.activityId ||
    workout.sport !== 'cycling' ||
    !canLinkSport(workout, activity)
  )
    fail('INVALID_LINK', 'Choose a compatible cycling recording.');
  return relinkRecording(workout, activity, method);
}

/** Change the recording of an automatic completion within a single provider. */
export function replaceAutomaticRecording(workout: Workout, activity: Activity): EntityChange {
  const completion = workout.completion;
  if (
    !completion?.activityId ||
    completion.linkMethod !== 'automatic' ||
    completion.source !== activity.provider ||
    !canLinkSport(workout, activity)
  )
    fail('INVALID_LINK', 'Choose a compatible recording.');
  return relinkRecording(workout, activity, 'automatic');
}

// Preserve the log and only move the source pointer and the measurements
// owned by the recording. The caller validates the kind of replacement.
function relinkRecording(
  workout: Workout,
  activity: Activity,
  method: 'manual' | 'automatic' | null,
): EntityChange {
  const { linkMethod: _priorMethod, ...log } = workout.completion!;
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
