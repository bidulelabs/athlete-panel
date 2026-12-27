import { clearInactiveFiles } from './proposal-files';
import { planningWindowSchema, type WorkspaceState } from '../../packages/contracts/src';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { planningRecords, type BoundedContext } from './proposal-validation';
import { checkDemoAgentStorage } from './demo';

export async function rememberPlanningRead(
  tx: Transaction,
  grantId: string,
  context: BoundedContext,
) {
  const contextDigest = digest(canonical(context));
  const inserted = await tx`insert into agent_bridge.planning_reads(grant_id,digest,snapshot)
    values(${grantId},${contextDigest},${tx.json(context as never)})
    on conflict (grant_id,digest) do nothing`;
  if (inserted.count) await checkDemoAgentStorage(tx, grantId);
  return contextDigest;
}

export function forgetExpiredReads() {
  return transaction(async (tx) => {
    await clearInactiveFiles(tx);
    await tx`delete from agent_bridge.planning_reads r using host.grants g
      where r.grant_id=g.id and g.expires_at<=now()`;
  });
}
export async function savedWorkoutWindow(tx: Transaction, grantId: string, readDigest: string) {
  const [read] = await tx`select snapshot->'workoutWindow' as dates from agent_bridge.planning_reads
    where grant_id=${grantId} and digest=${readDigest}`;
  const parsed = planningWindowSchema.safeParse(read?.dates);
  assert(parsed.success, 'stale_context', 'Refresh workout dates before proposing changes.', 409);
  return parsed.data;
}

export async function proposalBaseline(
  tx: Transaction,
  grantId: string,
  readDigest: string,
  current: BoundedContext,
) {
  const [read] = await tx<
    { snapshot: WorkspaceState & Pick<BoundedContext, 'workoutWindow' | 'accessDigest'> }[]
  >`select snapshot from agent_bridge.planning_reads
    where grant_id=${grantId} and digest=${readDigest}`;
  const snapshot = read && {
    ...read.snapshot,
    ...planningRecords(read.snapshot, !!current.workoutWindow),
  };
  // Validate the same privacy projection that will be saved with the proposal.
  assert(
    snapshot &&
      digest(
        canonical({ ...current, activities: snapshot.activities, health: snapshot.health }),
      ) === readDigest,
    'stale_context',
    'Training context changed. Read it again and review your proposal.',
    409,
  );
  return snapshot;
}
