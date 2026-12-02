import { canLinkSport, operationContracts, type EntityChange } from '@athlete-panel/contracts';
import { persistAndAudit } from '../../instance/commit';
import { loadWorkspace, stateWithChanges } from '../../instance/services';
import { transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import { applyCommands, validateWorkspace } from '../training/public/server';
import { correctActivitySport } from './sport-correction';

export function setActivitySport(body: unknown) {
  const { idempotencyKey, ...input } =
    operationContracts['activity-records']['set-sport'].input.parse(body);
  return transaction((tx) =>
    idempotent(tx, idempotencyKey, { operation: 'activity.setSport', ...input }, async () => {
      const state = await loadWorkspace(tx, undefined, {
        records: 'linked',
        activityIds: [input.id],
      });
      const before = state.activities.find((activity) => activity.id === input.id);
      assert(before, 'NOT_FOUND', 'This activity is no longer available.', 404);
      assert(
        before.revision === input.expectedRevision,
        'STALE_REVISION',
        'This activity changed.',
        409,
      );
      const next = correctActivitySport(before, input.selection);
      const linked = state.workouts.find((workout) => workout.completion?.activityId === before.id);
      const conflict = linked && !canLinkSport(linked, next);
      const confirmed = input.confirmUnlink;
      if (conflict || confirmed)
        assert(
          conflict && confirmed?.id === linked.id && confirmed.expectedRevision === linked.revision,
          'STALE_REVISION',
          'Review the linked workout before changing this activity’s sport.',
          409,
        );
      if (next === before) return { revision: before.revision };

      const after = { ...next, revision: before.revision + 1 };
      const changes: EntityChange[] = [{ entity: 'activity', id: before.id, before, after }];
      if (confirmed) {
        const unlink = applyCommands(state, [{ action: 'workout.unlink', ...confirmed }], {
          actor: 'owner',
        });
        changes.push(...unlink.changes);
      }
      validateWorkspace(stateWithChanges(state, changes));
      await persistAndAudit(
        tx,
        changes,
        after.importedSport ? 'activity.setSport' : 'activity.resetSport',
      );
      return { revision: after.revision };
    }),
  );
}
