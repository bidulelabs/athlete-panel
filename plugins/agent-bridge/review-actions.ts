import {
  type Activity,
  type EntityChange,
  type ProposalReviewAction,
  type ProposalDetails,
  type Workout,
} from '@athlete-panel/contracts';
import { canonical } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { withoutStepNotes } from './proposal-validation';

type Action = { action: string; id?: string; expectedActivityRevision?: number | null };
export const hasSportCorrection = (commands: readonly Action[]) =>
  commands.some((c) => c.action === 'workout.correctSport');

type SharedRecords = { workouts: Workout[]; activities: Activity[] };
function correctionActions(
  change: EntityChange,
  changeIndex: number,
  expectedActivityRevision: number | null | undefined,
  shared: SharedRecords,
): ProposalReviewAction[] {
  const before = change.before as Workout | null;
  const after = change.after as Workout | null;
  const source = shared.workouts.find((w) => w.id === change.id);
  assert(
    before?.completion &&
      after?.completion &&
      source?.completion &&
      (before.sport !== after.sport || before.sportSubgroup !== after.sportSubgroup),
    'proposal_changed',
    'Refresh the recorded workout before correcting its sport.',
    409,
  );
  const id = before.completion.activityId;
  const activity = id ? shared.activities.find((a) => a.id === id) : undefined;
  assert(!id || activity, 'out_of_scope', 'The linked recording must be shared.', 403);
  assert(
    (activity?.revision ?? null) === expectedActivityRevision,
    'STALE_REVISION',
    'Read the current recording before correcting the workout sport.',
    409,
  );
  const rows: ProposalReviewAction[] = [];
  rows.push({
    kind: 'sportCorrection',
    changeIndex,
    reasonShared: !!source.completion.reason,
    ...(activity && {
      recording: { sport: activity.sport, sportSubgroup: activity.sportSubgroup },
    }),
  });
  // The correction and a new recording share one entity revision, but have separate rows.
  if (!id && after.completion.activityId) rows.push({ kind: 'activityLink', changeIndex });
  return rows;
}

// Use only validated commands and the final domain diff. Other edits, including
// ordering effects, keep one review item per change. No client-supplied counts.
export function logicalReviewActions(
  commands: readonly Action[],
  changes: EntityChange[],
  shared: SharedRecords,
  matching = false,
): ProposalReviewAction[] | undefined {
  const corrections = new Map(
    commands.flatMap((c) =>
      c.action === 'workout.correctSport' && c.id
        ? [[c.id, c.expectedActivityRevision] as const]
        : [],
    ),
  );
  if (!corrections.size && !matching) return;
  const rows: ProposalReviewAction[] = [];
  for (const [changeIndex, change] of changes.entries()) {
    if (change.entity !== 'workout' || !corrections.has(change.id)) {
      const linked =
        matching &&
        change.entity === 'workout' &&
        !(change.before as Workout | null)?.completion?.activityId &&
        !!(change.after as Workout | null)?.completion?.activityId;
      rows.push({ kind: linked ? 'activityLink' : 'change', changeIndex });
      continue;
    }
    rows.push(...correctionActions(change, changeIndex, corrections.get(change.id), shared));
    corrections.delete(change.id);
  }
  assert(
    !corrections.size,
    'proposal_changed',
    'A sport correction no longer has a matching change.',
    409,
  );
  return rows;
}

// Only the approved comparison fields leave proposal storage. Keep the originals
// for replay, audit and Undo, including any protected annotations or exercises.
function reviewWorkout(w: Workout, reasonShared: boolean): Workout {
  const {
    id,
    revision,
    title,
    kind,
    schedule,
    order,
    sport,
    sportSubgroup,
    durationSeconds,
    distanceMeters,
    plannedElevationGainMeters,
    steps,
    completion,
  } = w;
  return {
    id,
    revision,
    title,
    kind,
    schedule,
    order,
    sport,
    sportSubgroup,
    durationSeconds,
    distanceMeters,
    plannedElevationGainMeters,
    notes: '',
    steps: withoutStepNotes(steps),
    completion: completion && {
      source: completion.source,
      activityId: completion.activityId,
      status: completion.status,
      durationSeconds: completion.durationSeconds,
      distanceMeters: completion.distanceMeters,
      elevationGainMeters: completion.elevationGainMeters,
      performedDate: completion.performedDate,
      rpe: completion.rpe,
      reason: reasonShared ? completion.reason : '',
    },
  };
}

// A separate pending edit may accompany links. Keep the actual prescription
// visible, but do not expose unchanged private annotations through its diff.
function planComparison(w: Workout, other: Workout): Workout {
  return {
    ...w,
    ...(w.notes === other.notes && { notes: '' }),
    ...(canonical(w.steps) === canonical(other.steps) && { steps: withoutStepNotes(w.steps) }),
    ...(w.exercises &&
      canonical(w.exercises) === canonical(other.exercises ?? []) && {
        exercises: w.exercises.map(({ instructions: _private, ...exercise }) => exercise),
      }),
  };
}

export function projectSportCorrections(
  changes: ProposalDetails['changes'],
  actions: ProposalReviewAction[],
  sharedReasons?: ReadonlySet<string>,
) {
  const projected = [...changes];
  for (const action of actions) {
    const change = changes[action.changeIndex];
    if (action.kind === 'change') {
      if (sharedReasons && change?.entity === 'workout' && change.before && change.after)
        projected[action.changeIndex] = {
          ...change,
          before: planComparison(change.before, change.after),
          after: planComparison(change.after, change.before),
        };
      continue;
    }
    assert(
      change?.entity === 'workout' && change.before && change.after,
      'proposal_changed',
      'The recorded workout is unavailable.',
      409,
    );
    if (action.kind === 'activityLink' && projected[action.changeIndex] !== change) continue;
    const reasonShared =
      action.kind === 'sportCorrection' ? action.reasonShared : !!sharedReasons?.has(change.id);
    projected[action.changeIndex] = {
      ...change,
      before: reviewWorkout(change.before, reasonShared),
      after: reviewWorkout(change.after, reasonShared),
    };
  }
  return projected;
}
