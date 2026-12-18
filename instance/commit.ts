import type { EntityChange } from '../packages/contracts/src';
import type { Transaction } from '../packages/host/src/db';
import { audit } from '../packages/host/src/audit';
import { syncFileLinks, type WorkoutFileChanges } from '../plugins/training/file-links';
import { persistChanges } from './services';
/** The caller retains authorization, idempotency and transaction ownership, including no-op audits. */
export async function persistAndAudit(
  tx: Transaction,
  changes: EntityChange[],
  summary: string,
  actor = 'owner',
  files?: WorkoutFileChanges,
): Promise<string> {
  await persistChanges(changes, tx);
  const id = await audit(tx, changes, summary, actor);
  // Activity corrections and source retractions can also clear a workout log.
  await syncFileLinks(tx, id, changes, files);
  return id;
}
