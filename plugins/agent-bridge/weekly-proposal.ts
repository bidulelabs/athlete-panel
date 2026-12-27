import {
  isRest,
  weeklyPreviewSchema,
  type GrantScope,
  type MutationResult,
  type WeeklyEvidence,
  type PlanningWindow,
  type Workout,
  type WorkspaceState,
  type proposalSubmissionSchema,
} from '@athlete-panel/contracts';
import type { z } from 'zod';
import { canonical } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { effectiveDate, todayInTimeZone } from '../training/public/shared';
import { loadComparisonStates } from './workout-dates';
import { plannedWeekChange } from '../training/public/server';
import { overlappingWorkouts, readWeeklyReview } from './weekly-review';

type Submission = z.infer<typeof proposalSubmissionSchema>;
const fields = new Set([
  'title',
  'schedule',
  'durationSeconds',
  'distanceMeters',
  'plannedElevationGainMeters',
  'steps',
]);
function requireWeeklyEdits(input: Submission) {
  const ids = new Set<string>();
  for (const c of input.commands) {
    assert(
      c.action === 'workout.update' &&
        !ids.has(c.id) &&
        Object.keys(c.values).every(
          (k) =>
            fields.has(k) ||
            (input.weeklyEvidence?.query.multisport && (k === 'sport' || k === 'sportSubgroup')),
        ),
      'invalid_weekly_target',
      'Update each pending prescription once. Propose other actions separately.',
      400,
    );
    ids.add(c.id);
  }
  assert(
    ids.size &&
      !input.activityEvidence &&
      !input.strengthEvidence &&
      !input.athleteReported &&
      !input.comparisonEvidence &&
      !input.splitEvidence &&
      !input.attachments &&
      !input.deleteUnusedFileIds &&
      !input.libraryRevisions &&
      !input.requirements &&
      !input.retryRejected,
    'invalid_weekly_target',
    'Submit the weekly adjustment separately.',
    400,
  );
  return ids;
}

export async function checkWeeklySource(
  tx: Transaction,
  access: GrantScope,
  id: string,
  evidence: WeeklyEvidence,
) {
  const review = await readWeeklyReview(tx, access, id, evidence.query);
  assert(
    review.planning && review.weeklyEvidence?.digest === evidence.digest,
    'stale_weekly_evidence',
    'The reviewed week or its sources changed. Refresh the weekly review.',
    409,
  );
  return {
    multisport: review.multisport,
    weekStartsOn: review.weekStartsOn,
    basis: review.basis,
    planning: review.planning,
  };
}

export async function prepareWeeklyEdits(
  tx: Transaction,
  access: GrantScope,
  id: string,
  input: Submission,
  evidence: WeeklyEvidence,
  predecessors: string[],
) {
  const ids = requireWeeklyEdits(input);
  const { planning } = await checkWeeklySource(tx, access, id, evidence);
  const pending = new Set(planning.sessions.filter((w) => w.status === 'pending').map((w) => w.id));
  assert(
    [...ids].every((target) => pending.has(target)),
    'forbidden',
    'Choose a pending workout in the shared week.',
    403,
  );
  const overlaps = await overlappingWorkouts(tx, id, [...ids]);
  assert(
    overlaps.every((o) => predecessors.includes(o.proposalId)),
    'pending_weekly_edit',
    'A proposal already targets this workout. Review it before submitting a revision.',
    409,
  );
  return { planning, ids };
}

export async function weeklyPreview(
  input: Submission,
  prepared: Awaited<ReturnType<typeof prepareWeeklyEdits>>,
  before: WorkspaceState,
  result: MutationResult,
  tx: Transaction,
  window?: PlanningWindow,
) {
  const { planning, ids } = prepared;
  assert(
    result.changes.length === ids.size,
    'invalid_weekly_target',
    'Each requested update must change exactly one workout.',
    400,
  );
  const today = todayInTimeZone(before.profile?.timezone);
  const editedSteps = new Set(
    input.commands.flatMap((c) => (c.action === 'workout.update' && c.values.steps ? [c.id] : [])),
  );
  function projection(w: Workout, state: WorkspaceState) {
    const date = effectiveDate(w, state.plans);
    assert(
      date &&
        date >= today &&
        date >= planning.from &&
        date <= planning.to &&
        !w.completion &&
        !isRest(w),
      'forbidden',
      'Choose a pending workout within the selected upcoming week.',
      403,
    );
    return {
      date,
      title: w.title,
      sport: w.sport,
      sportSubgroup: w.sportSubgroup ?? null,
      schedule: w.schedule,
      durationSeconds: w.durationSeconds,
      distanceMeters: w.distanceMeters,
      plannedElevationGainMeters: w.plannedElevationGainMeters,
      ...(editedSteps.has(w.id) && { steps: w.steps }),
    };
  }
  const changes = result.changes.map((c) => {
    assert(
      c.entity === 'workout' && ids.delete(c.id),
      'invalid_weekly_target',
      'The adjustment changes another record.',
      400,
    );
    const from = projection(
      before.workouts.find((w) => w.id === c.id)!,
      before,
    );
    const to = projection(
      result.state.workouts.find((w) => w.id === c.id)!,
      result.state,
    );
    assert(
      canonical(from) !== canonical(to),
      'invalid_weekly_target',
      'Omit unchanged workouts.',
      400,
    );
    return { id: c.id, before: from, after: to };
  });
  const { weekStart, weekEnd, from, to, partial } = planning;
  const [saved, revised] = await loadComparisonStates(
    tx,
    window,
    { from, to },
    before,
    result.state,
  );
  return weeklyPreviewSchema.parse({
    weekStart,
    weekEnd,
    from,
    to,
    partial,
    changes,
    ...plannedWeekChange(saved, revised, planning),
  });
}
