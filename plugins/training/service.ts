import { z } from 'zod';
import {
  commandsSchema,
  raceCopyActor,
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

export function measureDemoWorkspaceUsage(state: WorkspaceState): DemoWorkspaceUsage {
  const collections = {
    plans: state.plans,
    workouts: state.workouts,
    notes: state.notes,
    events: state.events,
    periods: state.periods,
    injuries: state.injuries,
    racePlans: state.racePlans,
    raceScenarios: state.raceScenarios,
    raceReviews: state.raceReviews,
    rehearsals: state.rehearsals,
  };
  const entityCount =
    collections.plans.length +
    collections.workouts.length +
    collections.notes.length +
    collections.events.length +
    collections.periods.length +
    collections.injuries.length +
    collections.racePlans.length +
    collections.raceScenarios.length +
    collections.raceReviews.length +
    collections.rehearsals.length;
  const serializedBytes = Buffer.byteLength(
    JSON.stringify({ profile: state.profile, ...collections }),
    'utf8',
  );
  return { entityCount, serializedBytes };
}

export function assertPublicDemoWorkspaceWithinLimits(
  state: WorkspaceState,
  deleted: DemoWorkspaceUsage = { entityCount: 0, serializedBytes: 0 },
): void {
  if (!isPublicDemo()) return;
  const { entityCount, serializedBytes } = measureDemoWorkspaceUsage(state);
  if (
    entityCount + deleted.entityCount > PUBLIC_DEMO_MAX_ENTITIES ||
    serializedBytes + deleted.serializedBytes > PUBLIC_DEMO_MAX_WORKSPACE_BYTES
  ) {
    throw new AppError(
      'public_demo_limit',
      'The shared public demo has reached its storage limit until the next reset.',
      429,
    );
  }
}

// Read tombstones after persistence, so deletes and undo are reflected exactly once.
async function checkRetainedDemoWorkspace(tx: Transaction, state: WorkspaceState) {
  if (!isPublicDemo()) return;
  const training = await repositories.workout.deletedUsage(tx);
  const athlete = await repositories.profile.deletedUsage(tx);
  assertPublicDemoWorkspaceWithinLimits(state, {
    entityCount: training.entityCount + athlete.entityCount,
    serializedBytes: training.serializedBytes + athlete.serializedBytes,
  });
}

export async function applyOwnerCommands(
  tx: Transaction,
  commands: Command[],
  auditActor = 'owner',
) {
  const activityIds = commands.flatMap((command) =>
    command.action === 'workout.link' ? [command.activityId] : [],
  );
  const result = applyCommands(
    await loadWorkspace(tx, undefined, { records: 'linked', activityIds }),
    commands,
    { actor: 'owner' },
  );
  const id = result.changes.length
    ? await persistAndAudit(
        tx,
        result.changes,
        commands.map((c) => c.action).join(', '),
        auditActor,
      )
    : null;
  if (result.changes.length) await checkRetainedDemoWorkspace(tx, result.state);
  return { id, changes: result.changes };
}
export async function mutate(body: unknown) {
  const input = z
    .object({ commands: commandsSchema, idempotencyKey: z.uuid() })
    .strict()
    .parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'mutate', commands: input.commands }, () =>
      applyOwnerCommands(tx, input.commands),
    ),
  );
}
function checkUndoAgainstLaterChanges(state: WorkspaceState, changes: EntityChange[]) {
  const restoredState = stateWithChanges(state, changes);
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
    validateWorkspace(restoredState);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'NOT_FOUND')
      throw new AppError('undo_conflict', `${error.message} No records were changed.`, 409);
    throw error;
  }
  return restoredState;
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
  const activityIds = original.flatMap((change) => {
    if (change.entity === 'activity') return [change.id];
    const activityId =
      change.entity === 'workout' && (change.before as Workout | null)?.completion?.activityId;
    return activityId ? [activityId] : [];
  });
  const state = await loadWorkspace(tx, undefined, { records: 'linked', activityIds });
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
  const restoredState = checkUndoAgainstLaterChanges(state, changes);
  await persistChanges(changes, tx);
  await checkRetainedDemoWorkspace(tx, restoredState);
  const id = await audit(
    tx,
    changes,
    `Undo: ${entry.summary}`,
    entry.actor === raceCopyActor ? raceCopyActor : 'owner',
  );
  await tx`update host.changes set undone_at=now(),undo_id=${id} where id=${changeId}`;
  return { id, changes };
}
