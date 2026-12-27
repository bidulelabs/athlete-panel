import type {
  Workout,
  CommandInput,
  WorkoutMatchPreview,
  WorkoutMatchRequest,
  WorkoutSportCorrection,
  WorkspaceState,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { applyCommands, DomainError } from './engine';
import { completionChangeOnly } from './engine/finalize';
import { guardTrackedWorkouts } from './engine/handlers/benchmark';
import { recordedSportConflict } from './recorded-sport';
import type { GarminMatchTarget } from './garmin-matches';

// Check occupancy without fetching titles, dates or IDs of unshared workouts.
export async function claimedWorkoutActivities(tx: Transaction, ids: string[]) {
  const links = await tx<{ id: string }[]>`select data#>>'{completion,activityId}' as id
    from training.records where kind='workout' and not deleted
    and data#>>'{completion,activityId}'=any(${ids}::text[])`;
  return new Set(links.map((link) => link.id));
}

// Only the correction validator may supply a proposed sport. A choice from
// the browser never authorizes a sport change or an implicit unlink.
export function workoutMatchTargets(
  state: Pick<WorkspaceState, 'workouts' | 'activities'>,
  requests: readonly WorkoutMatchRequest[],
  corrections: readonly WorkoutSportCorrection[] = [],
): GarminMatchTarget[] {
  return requests.map(({ workoutId, expectedRevision, expectedActivityRevision }) => {
    const workout = state.workouts.find((w) => w.id === workoutId);
    const correction = corrections.find((c) => c.id === workoutId);
    if (
      !workout ||
      workout.revision !== expectedRevision ||
      workout.completion?.activityId ||
      expectedActivityRevision !== null
    )
      throw new DomainError('STALE_REVISION', 'This workout is unavailable or already linked.');
    if (correction) {
      if (
        correction.expectedRevision !== expectedRevision ||
        correction.expectedActivityRevision !== expectedActivityRevision ||
        recordedSportConflict(workout, correction.values)
      )
        throw new DomainError('INVALID_SPORT', 'Review the final workout sport again.');
      return { workoutId, expectedRevision, finalSport: correction.values };
    }
    return { workoutId, expectedRevision };
  });
}

// Synthesize only these owner-selected links. Do not pass agent payloads to
// the owner command parser. The ordinary agent command allowlist stays closed.
export function previewOwnerWorkoutLinks(
  before: WorkspaceState,
  actions: WorkoutMatchPreview['actions'],
) {
  if (!actions.length) return { state: before, changes: [] };
  const commands: CommandInput[] = actions.map((a) => {
    const w = before.workouts.find((w) => w.id === a.workoutId);
    const activity = before.activities.find((r) => r.id === a.activityId);
    if (
      !w ||
      w.completion?.activityId ||
      a.expectedActivityRevision !== null ||
      !activity ||
      activity.provider !== 'garmin' ||
      activity.revision !== a.activityRevision ||
      w.sport !== a.finalSport.sport ||
      (w.sportSubgroup ?? null) !== a.finalSport.sportSubgroup
    )
      throw new DomainError('INVALID_LINK', 'Review the workout and recording again.');
    return {
      action: 'workout.link',
      id: w.id,
      expectedRevision: a.expectedRevision,
      activityId: activity.id,
    };
  });
  const result = applyCommands(before, commands, { actor: 'owner' });
  const expected = new Map(actions.map((a) => [a.workoutId, a.activityId]));
  if (
    result.changes.length !== actions.length ||
    !result.changes.every(
      (c) =>
        c.entity === 'workout' &&
        c.before &&
        c.after &&
        completionChangeOnly(c.before as Workout, c.after as Workout) &&
        expected.has(c.id) &&
        (c.after as Workout).completion?.activityId === expected.get(c.id),
    )
  )
    throw new DomainError(
      'HISTORY_CONFLICT',
      'Only the selected links can change. Refresh the workout order first.',
    );
  guardTrackedWorkouts(before, result.state, result.changes);
  return result;
}
