import {
  historicalScope,
  planningScope,
  objectiveQuerySchema,
  type GrantScope,
  type ObjectiveCommand,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { loadWorkspace } from '../../instance/services';
import { checkObjective, readObjectives } from '../training/public/server';
import { boundedContext } from './proposal-validation';
import { scopedGrantRead } from './race-access';

export async function assertObjectiveAccess(tx: Transaction, access: GrantScope, write = false) {
  const planning = planningScope(access);
  assert(
    !isPublicDemo() &&
      planning?.objectives?.read &&
      !planning.logOnly &&
      (!write || planning.objectives.propose) &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('training', tx)) &&
      (await readRuntimePluginEnabled('activity-records', tx)),
    'forbidden',
    'Share phase objectives on a private planning connection. Changes need separate permission.',
    403,
  );
  return planning;
}
async function context(tx: Transaction, access: GrantScope, grantId: string, write: boolean) {
  const planning = await assertObjectiveAccess(tx, access, write);
  const history = historicalScope(access);
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const planIds = boundedContext(state, planning, history).plans.map((p) => p.id);
  return { state, scope: { planning, history, grantId, planIds } };
}
export async function readSharedObjectives(
  tx: Transaction,
  access: GrantScope,
  id: string,
  query: unknown,
) {
  const { state, scope } = await context(tx, access, id, false);
  return readObjectives(tx, state, objectiveQuerySchema.parse(query), scope);
}
export function objectivesForToken(token: string, body: unknown) {
  return scopedGrantRead(
    token,
    (tx, access, id) => readSharedObjectives(tx, access, id, body),
    assertObjectiveAccess,
  );
}
export async function checkObjectiveProposal(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  c: ObjectiveCommand,
  contextDigest: string,
) {
  const { state, scope } = await context(tx, access, grantId, true);
  assert(
    c.contextDigest === contextDigest,
    'stale_objective',
    'Refresh the selected objective.',
    409,
  );
  return checkObjective(tx, state, c, scope);
}
