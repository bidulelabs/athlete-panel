import { isDeepStrictEqual } from 'node:util';
import {
  type EntityChange,
  type MutationResult,
  type Workout,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { effectiveDate } from '../dates';
import { allEntities, equal, normalizeOrders, validateWorkspace } from './state';

export function onlyLoggedWeights(before: Workout, after: Workout): boolean {
  if (
    !before.completion ||
    !after.completion ||
    isDeepStrictEqual(before.completion.strengthLoads, after.completion.strengthLoads)
  )
    return false;
  const withoutLoads = (w: Workout) => ({
    ...w,
    revision: 0,
    completion: { ...w.completion, strengthLoads: undefined },
  });
  return isDeepStrictEqual(withoutLoads(before), withoutLoads(after));
}
export function completionChangeOnly(before: Workout, after: Workout): boolean {
  return isDeepStrictEqual(
    { ...before, revision: 0, completion: null },
    { ...after, revision: 0, completion: null },
  );
}
export function finalize(
  initial: WorkspaceState,
  state: WorkspaceState,
  workoutIdsCompletedByAgent: ReadonlySet<string>,
): MutationResult {
  normalizeOrders(state);
  const beforeById = new Map(allEntities(initial).map((entry) => [entry.value.id, entry]));
  const afterById = new Map(allEntities(state).map((entry) => [entry.value.id, entry]));
  for (const item of [...state.workouts, ...state.notes]) {
    const previous = beforeById.get(item.id)?.value as typeof item | undefined;
    if (previous && effectiveDate(previous, initial.plans) !== effectiveDate(item, state.plans))
      item.revision = previous.revision + 1;
  }
  const changes: EntityChange[] = [];
  for (const [id, entry] of beforeById) {
    const updated = afterById.get(id);
    if (!updated) changes.push({ entity: entry.entity, id, before: entry.value, after: null });
    else if (!equal(entry.value, updated.value)) {
      updated.value.revision = entry.value.revision + 1;
      changes.push({ entity: entry.entity, id, before: entry.value, after: updated.value });
    }
  }
  for (const [id, entry] of afterById) {
    if (!beforeById.has(id))
      changes.push({ entity: entry.entity, id, before: null, after: entry.value });
  }
  for (const change of changes) {
    if (change.entity === 'workout' || change.entity === 'note') {
      if (change.entity === 'workout' && change.before && change.after) {
        const before = change.before as Workout,
          after = change.after as Workout;
        if (
          onlyLoggedWeights(before, after) ||
          (workoutIdsCompletedByAgent.has(change.id) &&
            after.completion &&
            completionChangeOnly(before, after))
        ) {
          change.beforeEffectiveDate =
            before.completion?.performedDate ?? effectiveDate(before, initial.plans);
          change.afterEffectiveDate = after.completion!.performedDate;
          continue;
        }
      }
      change.beforeEffectiveDate = change.before
        ? effectiveDate(change.before as Workout, initial.plans)
        : null;
      change.afterEffectiveDate = change.after
        ? effectiveDate(change.after as Workout, state.plans)
        : null;
    }
  }
  const checked = validateWorkspace(state, initial);
  return { state: checked, changes: structuredClone(changes) };
}
