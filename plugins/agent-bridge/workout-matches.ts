import {
  emptyWorkspace,
  historicalScope,
  includesAgentDate,
  planningScope,
  type GrantScope,
  type Command,
  type StoredAgentCommand,
  type EntityChange,
  type PlanningWindow,
  type WorkoutMatchChoice,
  type WorkoutMatchPreview,
  type WorkoutMatchRequest,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { startOfWeek } from '../../packages/ui/src/calendar-dates';
import { canonical, decrypt, digest, encrypt } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { addDays, summarizeRange } from '../training/public/shared';
import {
  claimedWorkoutActivities,
  garminMatchTime,
  reviewGarminMatches,
  workoutMatchTargets,
} from '../training/public/server';
import {
  assertWorkoutEvidence,
  requireWorkoutHistory,
  type WorkoutEvidence,
} from './workout-evidence';

export function requireMatchAccess(access: GrantScope) {
  const scope = planningScope(access);
  const history = historicalScope(access);
  assert(
    !isPublicDemo() &&
      scope?.allowWorkoutActivityLinks &&
      scope.workoutDates &&
      !scope.logOnly &&
      history &&
      history.categories.includes('training') &&
      history.categories.includes('activities'),
    'forbidden',
    'This connection cannot propose links to recorded activities.',
    403,
  );
  return { scope, history };
}

type MatchInput = {
  access: GrantScope;
  snapshot: WorkoutEvidence;
  context: WorkoutEvidence;
  today: string;
  window: PlanningWindow;
  requests: WorkoutMatchRequest[];
  choices: WorkoutMatchChoice[];
  commands: readonly (Command | StoredAgentCommand)[];
  hasEdits: boolean;
};

function checkedTargets({
  commands,
  requests,
  snapshot,
  context,
}: Pick<MatchInput, 'commands' | 'requests' | 'snapshot' | 'context'>) {
  for (const command of commands) {
    if (command.action !== 'workout.update') continue;
    const workout = context.workouts.find((w) => w.id === command.id);
    assert(
      workout &&
        !workout.completion &&
        workout.revision === command.expectedRevision &&
        snapshot.workouts.some(
          (w) => w.id === command.id && w.revision === command.expectedRevision && !w.completion,
        ),
      'invalid_selection',
      'Edit only separate, shared pending workouts alongside matches.',
      409,
    );
  }
  const targets = workoutMatchTargets(
    context,
    requests,
    commands.filter((c) => c.action === 'workout.correctSport'),
  );
  for (const target of targets) {
    const original = snapshot.workouts.find((w) => w.id === target.workoutId);
    assert(
      original?.revision === target.expectedRevision,
      'stale_context',
      'Refresh workout history and request a new match.',
      409,
    );
  }
  return targets;
}

export async function matchPreview(
  tx: Transaction,
  { access, context, today, snapshot, window, requests, choices, commands, hasEdits }: MatchInput,
): Promise<WorkoutMatchPreview> {
  const { history } = requireMatchAccess(access);
  await requireWorkoutHistory(tx, access, 'garmin');
  const visible = {
    ...emptyWorkspace(),
    workouts: context.workouts,
    plans: context.plans,
    activities: context.activities,
  };
  const from = history.from && history.from > window.from ? history.from : window.from;
  const to = history.to < window.to ? history.to : window.to;
  const targets = checkedTargets({ commands, requests, snapshot, context });
  const recordings = visible.activities.filter((a) => a.provider === 'garmin');
  const occupiedActivityIds = await claimedWorkoutActivities(
    tx,
    recordings.map((a) => a.id),
  );
  const result = reviewGarminMatches(
    { ...visible, occupiedActivityIds, from: window.from, to: window.to, today },
    targets,
    choices,
  );
  assert(
    !result.stale,
    'stale_match',
    'A workout or activity changed or is already in use. Review the matches again.',
    409,
  );
  const saved = new Map(snapshot.activities.map((a) => [a.id, a]));
  const current = new Map(recordings.map((a) => [a.id, a]));
  const actions: WorkoutMatchPreview['actions'] = [];
  const rows = result.rows.map((row) => {
    assert(
      includesAgentDate(history, row.date) && row.date <= today,
      'out_of_scope',
      'Choose a workout within shared recording dates.',
      403,
    );
    for (const c of row.candidates) {
      const prior = saved.get(c.id);
      assert(
        prior && canonical(prior) === canonical(current.get(c.id)),
        'stale_match',
        'Recording evidence changed. Request a fresh proposal.',
        409,
      );
    }
    const selected = row.selected;
    if (selected)
      actions.push({
        action: 'workout.link',
        workoutId: row.workoutId,
        expectedRevision: row.expectedRevision,
        expectedActivityRevision: null,
        activityId: selected.id,
        activityRevision: selected.revision,
        finalSport: row.finalSport,
      });
    return { ...row, expectedActivityRevision: null };
  });
  const selected = new Map(actions.map((a) => [a.workoutId, a]));
  await assertWorkoutEvidence(
    tx,
    access,
    snapshot,
    context,
    requests.map((r) => {
      const a = selected.get(r.workoutId);
      return a
        ? {
            workoutId: r.workoutId,
            expectedRevision: r.expectedRevision,
            activityId: a.activityId,
            activityRevision: a.activityRevision,
          }
        : r;
    }),
  );
  const starts = new Set(rows.map((r) => startOfWeek(r.date, history.weekStartsOn)));
  const weeks = [...starts].sort().map((start) => {
    const end = addDays(start, 6);
    const startDate = start < from ? from : start;
    const endDate = end > to ? to : end;
    const summary = summarizeRange(visible, { startDate, endDate });
    return { from: startDate, to: endDate, ...garminMatchTime(summary, rows) };
  });
  return { rows, actions, weeks, ready: !!result.decisions && (actions.length > 0 || hasEdits) };
}

// Owner-only proof. Bind the server's re-evaluated evidence and
// decisions to this immutable proposal. A refresh issues a new envelope.
export function matchIdentity(
  proposal: { id: string; digest: string; grant_id: string },
  preview: WorkoutMatchPreview,
  state: WorkspaceState,
  changes: EntityChange[],
  currentDigest: string,
) {
  const selected = new Set(preview.actions.map((a) => a.activityId));
  return digest(
    canonical({
      proposal: proposal.id,
      grant: proposal.grant_id,
      digest: proposal.digest,
      preview,
      changes,
      currentDigest,
      recordings: state.activities
        .filter((a) => selected.has(a.id))
        .map((a) => [a.id, a.externalId, a.provenance?.sourceAccountId, a.revision])
        .sort(),
    }),
  );
}
const purpose = 'workout-match-review:';
export const sealMatchReview = (identity: string) => encrypt(purpose + identity);
export function assertMatchReview(identity: string | null, proof?: string) {
  let reviewed;
  try {
    if (proof) reviewed = decrypt(proof);
  } catch {
    /* Treat invalid or rotated proof as stale. */
  }
  assert(
    identity && reviewed === purpose + identity,
    'stale_match',
    'Review the current recording selection before applying.',
    409,
  );
}
