import {
  historicalScope,
  includesAgentDate,
  planningScope,
  type AgentCommand,
  type Command,
  type GrantScope,
  type HistoryScope,
  type PlanningWindow,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { effectiveDate, matchingDate, workoutInWindow } from '../training/public/shared';
import type { BoundedContext } from './proposal-validation';
import { resolveWorkoutWindow } from './workout-dates';

export type WorkoutEvidence = Pick<
  BoundedContext,
  'workouts' | 'plans' | 'activities' | 'workoutWindow' | 'accessDigest'
>;
type CommandTarget = {
  workoutId: string;
  expectedRevision: number;
  // The original result is independent of a recording chosen during review.
  // A manual correction explicitly expects null even when a link is selected.
  correctionActivityRevision?: number | null;
};
type Target = CommandTarget &
  (
    | { activityId: string; activityRevision: number }
    | { activityId?: never; activityRevision?: never }
  );

/** For scopedGrantRead, check before selecting candidates and before delivery.
 * A retained link needs Activity history. A new Garmin choice also needs Garmin. */
export async function requireWorkoutHistory(
  tx: Transaction,
  access: GrantScope,
  recording?: 'linked' | 'garmin',
) {
  const planning = planningScope(access);
  const history = historicalScope(access);
  assert(
    !isPublicDemo() &&
      planning?.workoutDates &&
      !planning.logOnly &&
      history &&
      history.categories.includes('training') &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('training', tx)),
    'forbidden',
    'Share workout history and planning on a private connection.',
    403,
  );
  if (recording)
    assert(
      history.categories.includes('activities') &&
        (await readRuntimePluginEnabled('activity-records', tx)) &&
        (recording !== 'garmin' ||
          (planning.allowWorkoutActivityLinks && (await readRuntimePluginEnabled('garmin', tx)))),
      'forbidden',
      'The recording is unavailable on this connection.',
      403,
    );
  return { planning, history };
}

/** Both projections come from the server. Training checks final sport and
 * occupancy across all workouts, including those outside the shared window. */
export async function assertWorkoutEvidence(
  tx: Transaction,
  access: GrantScope,
  snapshot: WorkoutEvidence,
  current: WorkoutEvidence,
  targets: readonly Target[],
) {
  if (!targets.length) return;
  const original = indexEvidence(snapshot);
  const live = indexEvidence(current);
  const links = targets.filter((t) => t.activityId !== undefined);
  const { planning, history } = await requireWorkoutHistory(
    tx,
    access,
    links.length
      ? 'garmin'
      : targets.some((t) => original.workouts.get(t.workoutId)?.completion?.activityId)
        ? 'linked'
        : undefined,
  );
  assert(
    planning.allowWorkoutSportCorrections ||
      !targets.some((t) => t.correctionActivityRevision !== undefined),
    'forbidden',
    'This connection cannot correct recorded workout sports.',
    403,
  );
  const window = sharedWindow(snapshot, current);
  resolveWorkoutWindow(planning, history.to, window);
  assert(
    new Set(links.map((t) => t.workoutId)).size === links.length &&
      new Set(links.map((t) => t.activityId)).size === links.length,
    'stale_match',
    'Choose each workout and recording only once.',
    409,
  );
  for (const target of targets) {
    const saved = workoutSource(original, target, history, window);
    const latest = workoutSource(live, target, history, window);
    assert(
      saved.scheduled === latest.scheduled &&
        saved.day === latest.day &&
        saved.linked === latest.linked,
      'stale_context',
      'The workout changed. Read the workout again.',
      409,
    );
    const id = target.activityId ?? latest.linked;
    if (id) assertRecording(original, live, id, latest, target);
  }
}

function sharedWindow(snapshot: WorkoutEvidence, current: WorkoutEvidence) {
  const window = snapshot.workoutWindow;
  assert(
    window &&
      snapshot.accessDigest &&
      snapshot.accessDigest === current.accessDigest &&
      current.workoutWindow?.from === window.from &&
      current.workoutWindow.to === window.to,
    'stale_context',
    'Workout access changed. Refresh the shared dates.',
    409,
  );
  return window;
}

function indexEvidence(read: WorkoutEvidence) {
  return {
    plans: read.plans,
    workouts: new Map(read.workouts.map((w) => [w.id, w])),
    recordings: new Map(read.activities.map((a) => [a.id, a])),
  };
}

function workoutSource(
  read: ReturnType<typeof indexEvidence>,
  target: Target,
  history: HistoryScope,
  window: PlanningWindow,
) {
  const workout = read.workouts.get(target.workoutId);
  const day = workout && matchingDate(workout, read.plans);
  assert(
    workout &&
      day &&
      includesAgentDate(history, day) &&
      workoutInWindow(workout, read.plans, window),
    'out_of_scope',
    'Choose a workout within the shared training dates.',
    403,
  );
  assert(
    workout.revision === target.expectedRevision,
    'stale_context',
    'The workout changed. Read the workout again.',
    409,
  );
  const linked = workout.completion?.activityId;
  if (target.correctionActivityRevision !== undefined)
    assert(
      (linked ? read.recordings.get(linked)?.revision : null) === target.correctionActivityRevision,
      'stale_context',
      'The recording changed. Read the workout again.',
      409,
    );
  return {
    day,
    scheduled: effectiveDate(workout, read.plans),
    linked,
    provider: workout.completion?.source,
  };
}

function assertRecording(
  original: ReturnType<typeof indexEvidence>,
  live: ReturnType<typeof indexEvidence>,
  id: string,
  workout: ReturnType<typeof workoutSource>,
  target: Target,
) {
  const saved = original.recordings.get(id);
  const recording = live.recordings.get(id);
  assert(
    saved &&
      recording &&
      saved.localDate === workout.day &&
      recording.localDate === workout.day &&
      (target.activityId
        ? !workout.linked && recording.provider === 'garmin'
        : recording.provider === workout.provider),
    'out_of_scope',
    'Choose a shared recording on the workout day.',
    403,
  );
  assert(
    saved.revision === recording.revision &&
      saved.provider === recording.provider &&
      (!target.activityId || recording.revision === target.activityRevision),
    'stale_context',
    'The recording changed. Read the workout again.',
    409,
  );
}

// Check corrections and linked logs against the original evidence. Unrelated
// new recordings remain ordinary context changes.
export function workoutEvidenceTargets(
  commands: readonly (Command | AgentCommand)[],
  snapshot: WorkoutEvidence,
): CommandTarget[] {
  if (!snapshot.workoutWindow) return [];
  const linked = new Set(
    snapshot.workouts.filter((w) => w.completion?.activityId).map((w) => w.id),
  );
  return commands.flatMap<CommandTarget>((c) => {
    if (c.action === 'workout.correctSport')
      return [
        {
          workoutId: c.id,
          expectedRevision: c.expectedRevision,
          correctionActivityRevision: c.expectedActivityRevision,
        },
      ];
    if (
      (c.action === 'workout.complete' || c.action === 'workout.logStrengthLoads') &&
      linked.has(c.id)
    )
      return [{ workoutId: c.id, expectedRevision: c.expectedRevision }];
    return [];
  });
}
