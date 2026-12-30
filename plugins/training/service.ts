import { readOutcome } from './outcome-read';
import { checkObjective } from './objective-read';
import { readBenchmarks } from './benchmark-read';
import { z } from 'zod';
import { assertRaceUndoAvailable } from '../../instance/race-context';
import { pastRaceName, type TrainingEvent } from '@athlete-panel/contracts';
import { markFileChanges, undoFileLinks } from './file-links';
import { operationContracts, type FileEdit } from '@athlete-panel/contracts';
import {
  appleHealthCopyActor,
  appleHealthRestoreActor,
  raceCopyActor,
  fileCleanupActor,
  raceEffortProposalActor,
  racePlanSchema,
  type Command,
  type EntityChange,
  type Workout,
  type WorkspaceState,
} from '../../packages/contracts/src';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { canonical } from '../../packages/host/src/crypto';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { AppError, assert } from '../../packages/host/src/errors';
import {
  loadWorkspace,
  persistChanges,
  repositories,
  findEntity,
  stateWithChanges,
} from '../../instance/services';
import { applyCommands, effectiveDate, validateWorkspace } from './engine';
import { DomainError } from './engine/errors';
import { normalizeOrders } from './engine/state';
import { completionChangeOnly } from './engine/finalize';

export { idempotent } from '../../packages/host/src/idempotency';
import { idempotent } from '../../packages/host/src/idempotency';

export { audit } from '../../packages/host/src/audit';
import { audit } from '../../packages/host/src/audit';
import { persistAndAudit } from '../../instance/commit';
export const PUBLIC_DEMO_MAX_ENTITIES = 250;
export const PUBLIC_DEMO_MAX_WORKSPACE_BYTES = 1_500_000;

export type DemoWorkspaceUsage = {
  entityCount: number;
  serializedBytes: number;
};

export function assertPublicDemoWorkspaceWithinLimits({
  entityCount,
  serializedBytes,
}: DemoWorkspaceUsage) {
  if (!isPublicDemo()) return;
  if (entityCount > PUBLIC_DEMO_MAX_ENTITIES || serializedBytes > PUBLIC_DEMO_MAX_WORKSPACE_BYTES) {
    throw new AppError(
      'public_demo_limit',
      'The shared public demo has reached its storage limit until the next reset.',
      429,
    );
  }
}

// The profile contributes bytes but does not occupy a training record slot.
// All payloads use the same PostgreSQL representation, even after a soft delete.
export async function checkRetainedDemoWorkspace(tx: Transaction) {
  if (!isPublicDemo()) return;
  const training = await repositories.workout.storedUsage(tx);
  const athlete = await repositories.profile.storedUsage(tx, ['profile']);
  assertPublicDemoWorkspaceWithinLimits({
    entityCount: training.entityCount + athlete.entityCount,
    serializedBytes: training.serializedBytes + athlete.serializedBytes,
  });
}

export async function applyOwnerCommands(
  tx: Transaction,
  commands: Command[],
  auditActor = 'owner',
  fileEdits: FileEdit[] = [],
) {
  const activityIds = commands.flatMap((command) =>
    command.action === 'benchmark.attach' && command.source.activityId
      ? [command.source.activityId]
      : command.action === 'workout.link'
        ? [command.activityId]
        : [],
  );
  const initial = await loadWorkspace(tx, undefined, { records: 'linked', activityIds });
  for (const c of commands)
    if (c.action === 'event.create' && c.values.kind === 'race')
      assert(
        !initial.events.some(
          (e) =>
            e.pastRace &&
            e.date === c.values.date &&
            (e.raceType ?? 'trail') === (c.values.raceType ?? 'trail') &&
            pastRaceName(e.title) === pastRaceName(c.values.title),
        ),
        'duplicate_race',
        'An imported race already matches. Reuse it or specify another distance in Add past race.',
        409,
      );
  for (const c of commands)
    if (c.action === 'benchmark.attach' && c.source.activityId) {
      const page = await readBenchmarks(tx, initial, {
        activityId: c.source.activityId,
        workoutId: c.source.workoutId,
      });
      assert(
        c.sourceRevision === page.source?.revision &&
          (!c.source.lap || page.source?.efforts.some((x) => x.lap === c.source.lap)),
        'stale_recording',
        'Refresh the recording before attaching it.',
        409,
      );
    }
  const workoutCopies = new Map<string, string>();
  const first = commands[0];
  const result =
    commands.length === 1 &&
    first &&
    (first.action === 'objective.create' ||
      first.action === 'objective.revise' ||
      first.action === 'objective.retire')
      ? await checkObjective(tx, initial, first)
      : applyCommands(initial, commands, { actor: 'owner', workoutCopies });
  markFileChanges(initial, result.changes, commands, fileEdits);
  const id = result.changes.length
    ? await persistAndAudit(
        tx,
        result.changes,
        commands.map((c) => c.action).join(', '),
        auditActor,
        { workoutCopies, fileEdits },
      )
    : null;
  if (result.changes.length) await checkRetainedDemoWorkspace(tx);
  return { id, changes: result.changes };
}
export async function mutate(body: unknown) {
  const input = operationContracts.training.mutate.input.parse(body);
  return transaction((tx) =>
    idempotent(
      tx,
      input.idempotencyKey,
      {
        operation: 'mutate',
        commands: input.commands,
        ...(input.outcomeEvidence && { outcomeEvidence: input.outcomeEvidence }),
        ...(input.fileEdits ? { fileEdits: input.fileEdits } : {}),
      },
      async () => {
        if (input.outcomeEvidence) {
          const current = await readOutcome(
            tx,
            await loadWorkspace(tx, undefined, { records: 'linked' }),
            input.outcomeEvidence.query,
          );
          assert(
            current.row.evidenceStatus !== 'changed' &&
              current.phaseRevision === current.row.objective.phaseRevision &&
              canonical(current.evidence) === canonical(input.outcomeEvidence),
            'stale_outcome',
            'Refresh this outcome before saving.',
            409,
          );
        }
        return applyOwnerCommands(tx, input.commands, 'owner', input.fileEdits);
      },
    ),
  );
}
function checkUndoAgainstLaterChanges(state: WorkspaceState, changes: EntityChange[]) {
  const restoredState = stateWithChanges(state, changes);
  const locations = new Set(
    restoredState.profile?.equipmentPreferences?.locations.map((l) => l.id),
  );
  for (const workout of restoredState.workouts) {
    const id = workout.trainingLocationId;
    if (id && id !== 'bodyweight' && !locations.has(id))
      assert(
        false,
        'undo_conflict',
        'A workout still uses this training location. Update it first.',
        409,
      );
  }
  const currentDates = new Map(
    [...state.workouts, ...state.notes].map((item) => [item.id, effectiveDate(item, state.plans)]),
  );
  const changesById = new Map(changes.map((change) => [change.id, change]));
  for (const item of [...restoredState.workouts, ...restoredState.notes]) {
    const { schedule } = item;
    const date = effectiveDate(item, restoredState.plans);
    const change = changesById.get(item.id);
    assert(
      (schedule.kind !== 'plan' ||
        restoredState.plans.some((plan) => plan.id === schedule.planId)) &&
        (change !== undefined || date === currentDates.get(item.id)),
      'undo_conflict',
      'A later change to its plan prevents restoring the whole change. No records were changed.',
      409,
    );
    if (change) {
      const logged =
        change.entity === 'workout' &&
        change.before &&
        change.after &&
        (change.after as Workout).completion &&
        change.afterEffectiveDate === (change.after as Workout).completion!.performedDate &&
        completionChangeOnly(change.before as Workout, change.after as Workout);
      change.afterEffectiveDate = logged
        ? (change.after as Workout).completion!.performedDate
        : date;
    }
  }
  const normalizedState = structuredClone(restoredState);
  normalizeOrders(normalizedState);
  assert(
    normalizedState.workouts.every(
      (workout, index) => workout.order === restoredState.workouts[index]?.order,
    ),
    'undo_conflict',
    'A later change to the same day prevents restoring the whole change. No records were changed.',
    409,
  );
  try {
    validateWorkspace(restoredState, state);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'NOT_FOUND')
      throw new AppError('undo_conflict', `${error.message} No records were changed.`, 409);
    throw error;
  }
}
export async function undoChange(body: unknown) {
  const input = z.object({ id: z.uuid(), idempotencyKey: z.uuid() }).strict().parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'undo', id: input.id }, async () => {
      const [entry] = await tx`select actor from host.changes where id=${input.id}`;
      assert(
        entry?.actor !== raceCopyActor,
        'undo_unavailable',
        'This change belongs to a copy from another race and cannot be undone on its own.',
        409,
      );
      assert(
        entry?.actor !== raceEffortProposalActor,
        'undo_unavailable',
        'Past efforts added from a proposal cannot be undone here. Remove them on the Course tab of the race.',
        409,
      );
      assert(
        entry?.actor !== fileCleanupActor,
        'undo_unavailable',
        'This proposal permanently deleted files and cannot be undone.',
        409,
      );
      return undoChangeInTransaction(tx, input.id);
    }),
  );
}
export async function undoChangeInTransaction(tx: Transaction, changeId: string) {
  const [entry] = await tx`select * from host.changes where id=${changeId} for update`;
  assert(
    entry && !entry.undone_at,
    'undo_unavailable',
    'This change is missing or already undone.',
    409,
  );
  const original = entry.changes as EntityChange[];
  // Undo on an import decision is a lasting choice to count both activities.
  // Reversing it could remove the sole recording after the other app withdraws.
  assert(
    entry.actor !== appleHealthRestoreActor,
    'undo_unavailable',
    'A restored Apple Health recording cannot be hidden again through Undo.',
    409,
  );
  const activityIds = original.flatMap((change) => {
    if (change.entity === 'activity') return [change.id];
    const activityId =
      change.entity === 'workout' && (change.before as Workout | null)?.completion?.activityId;
    return activityId ? [activityId] : [];
  });
  const state = await loadWorkspace(tx, undefined, {
    records: 'linked',
    activityIds,
    conditionIds: original.filter((c) => c.entity === 'condition').map((c) => c.id),
  });
  for (const c of original)
    if (c.entity === 'event' && !c.before && (c.after as TrainingEvent | null)?.pastRace) {
      const independent =
        (entity: 'raceReview' | 'raceLink') => (value: { id: string; eventId: string }) =>
          value.eventId === c.id &&
          !original.some(
            (part) =>
              !part.before &&
              part.entity === entity &&
              part.id === value.id &&
              (part.after as { eventId: string })?.eventId === c.id,
          );
      assert(
        !state.raceReviews.some(independent('raceReview')) &&
          !state.raceLinks.some(independent('raceLink')) &&
          ![...state.racePlans, ...state.raceScenarios, ...state.rehearsals].some(
            (value) => value.eventId === c.id,
          ),
        'undo_conflict',
        'A review, recording or race plan now depends on this entry. Resolve the later change in Overview before undoing.',
        409,
      );
      await assertRaceUndoAvailable(tx, c.id);
    }
  const revisions = new Map<string, number>();
  for (const kind of new Set(original.map((change) => change.entity))) {
    const ids = original.filter((change) => change.entity === kind).map((change) => change.id);
    for (let offset = 0; offset < ids.length; offset += 200) {
      const rows = await tx<
        { id: string; revision: number }[]
      >`select id,revision from ${tx(repositories[kind].schema + '.records')} where kind=${kind} and id=any(${ids.slice(offset, offset + 200)})`;
      for (const row of rows) revisions.set(row.id, row.revision);
    }
  }
  const changes: EntityChange[] = [];
  for (const change of original) {
    const current = findEntity(state, change.entity, change.id);
    assert(
      canonical(current) ===
        canonical(
          change.entity === 'racePlan' && change.after
            ? racePlanSchema.parse(change.after)
            : change.after,
        ),
      'undo_conflict',
      'A later edit prevents restoring the whole change. No records were changed.',
      409,
    );
    // Revision monotonically increases on restoration, including deleted records.
    const storedRevision = revisions.get(change.id);
    if (change.after === null)
      assert(
        storedRevision === (change.before?.revision ?? 0) + 1,
        'undo_conflict',
        'A later change to the deleted record prevents restoring the whole change.',
        409,
      );
    const after = change.before
      ? {
          ...change.before,
          revision: Math.max(storedRevision ?? 0, current?.revision ?? 0) + 1,
        }
      : null;
    changes.push({
      ...change,
      before: current,
      after,
      ...('beforeEffectiveDate' in change
        ? {
            beforeEffectiveDate: change.afterEffectiveDate,
            afterEffectiveDate: change.beforeEffectiveDate,
          }
        : {}),
    });
  }
  checkUndoAgainstLaterChanges(state, changes);
  await persistChanges(changes, tx);
  await checkRetainedDemoWorkspace(tx);
  const id = await audit(
    tx,
    changes,
    `Undo: ${entry.summary}`,
    entry.actor === appleHealthCopyActor
      ? appleHealthRestoreActor
      : entry.actor === raceCopyActor
        ? raceCopyActor
        : 'owner',
  );
  await undoFileLinks(tx, changeId, id);
  await tx`update host.changes set undone_at=now(),undo_id=${id} where id=${changeId}`;
  return { id, changes };
}
