import type { Transaction } from '../../packages/host/src/db';
import { loadWorkspace } from '../../instance/services';
import { persistAndAudit } from '../../instance/commit';
import { applyCommands } from './engine';
import { automaticActivityMatches } from './activity-matching';

/** Match the eligible first imports under the domain lock. */
export async function autoLinkImportedActivities(
  tx: Transaction,
  dates: string | readonly string[],
  activityIds: string[],
  importsStartedAt?: Date,
) {
  if (!activityIds.length) return 0;
  const state = await loadWorkspace(tx, undefined, {
    records: 'linked',
    activityDates: typeof dates === 'string' ? [dates] : dates,
  });
  const eligible = new Set(
    importsStartedAt
      ? await eligibleImportedActivityIds(tx, activityIds, importsStartedAt)
      : activityIds,
  );
  const commands = automaticActivityMatches(state, eligible);
  // Each association is independently reviewable and undoable; imported facts aren't in this audit.
  let current = state;
  for (const command of commands) {
    const result = applyCommands(current, [command], { actor: 'owner', linkMethod: 'automatic' });
    await persistAndAudit(tx, result.changes, 'workout.autoLink', 'system');
    current = result.state;
  }
  return commands.length;
}

export async function eligibleImportedActivityIds(
  tx: Transaction,
  activityIds: string[],
  importsStartedAt: Date,
) {
  // Manual associations and sport edits while this scan was pending are explicit decisions.
  // Newly inserted IDs cannot have associations before their import jobs began. Keep that
  // lower bound across retries; the activity's performed date or matching job start is unsafe.
  const prior = await tx<{ id: string }[]>`
    select distinct case when change->>'entity'='activity' then change->>'id'
      else coalesce(change->'after'->'completion'->>'activityId', change->'before'->'completion'->>'activityId') end as id
    from host.changes, lateral jsonb_array_elements(changes) as change
    where created_at >= ${importsStartedAt} and
      ((change->>'entity'='workout' and (change->'after'->'completion'->>'activityId'=any(${activityIds}) or
       change->'before'->'completion'->>'activityId'=any(${activityIds})))
       or (actor='owner' and change->>'entity'='activity' and change->>'id'=any(${activityIds})))`;
  const excluded = new Set(prior.map((row) => row.id));
  return activityIds.filter((id) => !excluded.has(id));
}
