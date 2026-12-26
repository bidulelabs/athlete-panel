import {
  phaseObjectiveSchema,
  type ObjectiveCommand,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { fail } from '../errors';

export function handleObjective({ state, get, createId }: CommandContext, c: ObjectiveCommand) {
  const phase = get(state.periods, c.phaseId, c.expectedPhaseRevision);
  const fields = { phaseId: phase.id, phaseRevision: phase.revision };
  if (c.action === 'objective.create') {
    state.objectives.push(
      phaseObjectiveSchema.parse({
        ...fields,
        ...c.values,
        id: createId(c.id),
        status: 'active',
        revision: 1,
      }),
    );
    return;
  }
  const current = get(state.objectives, c.id, c.expectedRevision);
  if (current.phaseId !== phase.id || current.status !== 'active')
    fail('STALE_REVISION', 'Choose the current objective for this phase.');
  if (c.action === 'objective.retire') current.status = 'retired';
  else Object.assign(current, fields, c.values);
}

// A date overlap is never a substitute for the original phase identity.
// Apply the same invariant to moves, deletion and restoration through undo.
export function assertObjectivePhases(state: WorkspaceState) {
  const active = new Set<string>();
  for (const o of state.objectives) {
    if (o.status === 'retired') continue;
    const phase = state.periods.find((p) => p.id === o.phaseId);
    if (!phase || phase.startDate > o.startDate || phase.endDate < o.reviewDate)
      fail(
        'STALE_REVISION',
        'Keep the objective within its original phase. Revise or retire it before moving or deleting the phase.',
      );
    if (active.has(phase.id))
      fail('STALE_REVISION', 'Revise or retire the current objective first.');
    active.add(phase.id);
  }
}
