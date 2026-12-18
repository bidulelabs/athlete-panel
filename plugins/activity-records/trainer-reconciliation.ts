import { loadWorkspace, persistChanges } from '../../instance/services';
import type { Transaction } from '../../packages/host/src/db';
import { reconcileImportedCompletion } from '../training/public/server';

/** Run after the raw watch writes, in the same transaction as the import or review. */
export async function reconcileTrainerMatches(tx: Transaction, watchIds: string[]) {
  if (!watchIds.length) return;
  const matches = await tx<{ trainer_id: string; watch_id: string; sport: string }[]>`
    select m.trainer_id, m.watch_id, w.data->>'sport' as sport
    from activity_records.trainer_matches m
    join activity_records.records w on w.kind='activity' and w.id=m.watch_id
    where m.combined and m.watch_id=any(${watchIds})`;
  if (!matches.length) return;

  // A sport correction ends the combination. A temporary source exclusion only
  // withdraws the measurements, so the owner's decision survives restoration.
  const incompatible = matches.filter((m) => m.sport !== 'cycling').map((m) => m.watch_id);
  if (incompatible.length)
    await tx`delete from activity_records.trainer_matches where combined and watch_id=any(${incompatible})`;

  // Read the final projection once even if several watches contributed to one ride.
  const affected = new Set(matches.map((m) => m.trainer_id));
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const rides = new Map(state.activities.map((a) => [a.id, a]));
  const changes = state.workouts.flatMap((workout) => {
    const id = workout.completion?.activityId;
    if (!id || !affected.has(id)) return [];
    const change = reconcileImportedCompletion(workout, rides.get(id)!);
    return change ? [change] : [];
  });
  if (changes.length) await persistChanges(changes, tx);
}
