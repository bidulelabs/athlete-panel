import {
  workoutMatchPreviewSchema,
  type StoredAgentCommand,
  type Workout,
  type WorkoutMatchPreview,
  type WorkoutMatchRequest,
  type WorkoutSportCorrection,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { DomainError, stageCommands, validateWorkspace } from './engine';
import { matchingDate } from './activity-matching';
import { createCommandContext } from './engine/context';
import { handleCompletion } from './engine/handlers/completion';
import { completionChangeOnly, finalize } from './engine/finalize';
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

type Link = WorkoutMatchPreview['actions'][number];
type Edit = Extract<StoredAgentCommand, { action: 'workout.correctSport' | 'workout.update' }>;

function reviewedEdits(commands: readonly StoredAgentCommand[]) {
  const edits = new Map<string, Edit>();
  for (const command of commands) {
    if (command.action !== 'workout.correctSport' && command.action !== 'workout.update')
      throw new DomainError(
        'FORBIDDEN',
        'Only sport corrections and pending workout edits can accompany matches.',
      );
    if (edits.has(command.id))
      throw new DomainError('HISTORY_CONFLICT', 'Review one edit per workout.');
    edits.set(command.id, command);
  }
  return edits;
}

function selectedLinks(actions: readonly Link[]) {
  const parsed = workoutMatchPreviewSchema.shape.actions.max(100).safeParse(actions);
  if (!parsed.success || parsed.data.some((a) => a.expectedActivityRevision !== null))
    throw new DomainError('INVALID_LINK', 'Review the selected links again.');
  return parsed.data;
}

// The caller checks grant, date coverage, selection proof and out-of-window claims.
// Only synthesize a link from an owner selection against the resulting sport.
function appendLinks(
  initial: WorkspaceState,
  state: WorkspaceState,
  actions: readonly Link[],
  edits: ReadonlyMap<string, Edit>,
) {
  const owner = createCommandContext(initial, state, { actor: 'owner' });
  const selected = new Map<string, string>();
  for (const a of selectedLinks(actions)) {
    const w = state.workouts.find((w) => w.id === a.workoutId);
    const activity = state.activities.find((r) => r.id === a.activityId);
    if (
      !w ||
      selected.has(w.id) ||
      edits.get(w.id)?.action === 'workout.update' ||
      w.completion?.activityId ||
      !activity ||
      activity.provider !== 'garmin' ||
      activity.revision !== a.activityRevision ||
      matchingDate(w, state.plans) !== activity.localDate ||
      w.sport !== a.finalSport.sport ||
      (w.sportSubgroup ?? null) !== a.finalSport.sportSubgroup
    )
      throw new DomainError('INVALID_LINK', 'Review the workout and recording again.');
    // The regular handler verifies the initial workout revision, compatibility
    // and occupancy, including recordings already selected earlier in this batch.
    handleCompletion(owner, {
      action: 'workout.link',
      id: w.id,
      expectedRevision: a.expectedRevision,
      activityId: activity.id,
    });
    selected.set(w.id, activity.id);
  }
  return selected;
}

export function previewOwnerWorkoutLinks(
  before: WorkspaceState,
  actions: readonly Link[],
  commands: readonly StoredAgentCommand[] = [],
) {
  if (!actions.length && !commands.length) return { state: before, changes: [] };
  const edits = reviewedEdits(commands);
  const initial = commands.length ? undefined : validateWorkspace(before);
  const draft = initial
    ? { initial, state: structuredClone(initial) }
    : stageCommands(before, commands, { actor: 'agent' });
  const selected = appendLinks(draft.initial, draft.state, actions, edits);
  const result = finalize(draft.initial, draft.state, new Set());
  const expected = new Set([...edits.keys(), ...selected.keys()]);
  if (
    result.changes.length !== expected.size ||
    !result.changes.every((c) => {
      if (c.entity !== 'workout' || !expected.has(c.id) || !c.before || !c.after) return false;
      const after = c.after as Workout;
      const previous = c.before as Workout;
      const edit = edits.get(c.id);
      // Normalizing a day must not silently renumber a duration-only edit.
      if (edit?.action === 'workout.update')
        return (
          previous.order === after.order ||
          edit.values.order !== undefined ||
          c.beforeEffectiveDate !== c.afterEffectiveDate
        );
      const baseline = edit
        ? { ...previous, sport: after.sport, sportSubgroup: after.sportSubgroup }
        : previous;
      return (
        completionChangeOnly(baseline, after) &&
        (!selected.has(c.id) || after.completion?.activityId === selected.get(c.id))
      );
    })
  )
    throw new DomainError(
      'HISTORY_CONFLICT',
      'Only the reviewed workout edits and links can change. Refresh the workout order first.',
    );
  guardTrackedWorkouts(draft.initial, result.state, result.changes);
  return result;
}
