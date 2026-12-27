import {
  strengthHistoryQuerySchema,
  strengthHistoryResultSchema,
  type StrengthHistoryQuery,
  type Completion,
} from '@athlete-panel/contracts';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { loadProfile } from '../../instance/services';
import { todayInTimeZone } from './dates';
import { comparableStrength, normalizedMovement, strengthScanLimit } from './strength-comparison';

export async function readStrengthHistory(
  tx: Transaction,
  query: StrengthHistoryQuery,
  scope: { from: string | null; to: string; feedback: boolean; context?: boolean },
) {
  const q = strengthHistoryQuerySchema.parse(query);
  const from = q.from && (!scope.from || q.from > scope.from) ? q.from : scope.from;
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const to = [scope.to, today, q.to ?? today].sort()[0]!;
  assert(
    !from || from <= to,
    'invalid_strength_range',
    'Choose a start date on or before the last available history day.',
  );
  const name = normalizedMovement(q.target.name);
  // Match recorded names even after a prescription was edited or removed. Only
  // skipped rows use the prescription, exclusively to explain their exclusion.
  const key = q.target.movementId;
  const match = key
    ? tx`item->>'movementId'=${key}`
    : tx`lower(regexp_replace(btrim(coalesce(item->>'exerciseName',item->>'name')), '[[:space:]]+', ' ', 'g'))=${name}`;
  // A strength citation copies its sessions. Leave private explanations at the workout.
  const redact = !scope.feedback
    ? tx`- 'feedback' - 'rpe'`
    : scope.context
      ? tx`#- '{feedback,limiterNote}'`
      : tx`#- '{feedback,limiterNote}' #- '{feedback,injuryId}'`;
  const rows = await tx<{ id: string; revision: number; completion: Completion }[]>`
    select id,revision,((data->'completion') - 'notes' - 'reason' ${redact}) as completion
    from training.records where kind='workout' and not deleted
      and data#>>'{completion,performedDate}' between ${from ?? '0001-01-01'} and ${to}
      ${q.excludeWorkoutId ? tx`and id<>${q.excludeWorkoutId}` : tx``}
      ${q.after ? tx`and (data#>>'{completion,performedDate}',id)<(${q.after.performedDate},${q.after.workoutId})` : tx``}
      and (exists(select from jsonb_each(data#>'{completion,strengthSets}') as s(k,item) where ${match})
        or exists(select from jsonb_each(data#>'{completion,strengthLoads}') as l(k,item) where ${match})
        or (data#>>'{completion,status}'='skipped' and exists(
          select from jsonb_array_elements(case when jsonb_typeof(data->'exercises')='array'
          then data->'exercises' else '[]'::jsonb end) as skipped(item) where ${match})))
    order by data#>>'{completion,performedDate}' desc,id desc limit ${strengthScanLimit + 1}`;
  return strengthHistoryResultSchema.parse(comparableStrength(rows, q, from, to, scope.feedback));
}
export function strengthHistory(body: unknown) {
  const q = strengthHistoryQuerySchema.parse(body);
  return readSnapshot((tx) =>
    readStrengthHistory(tx, q, { from: null, to: '9999-12-31', feedback: false }),
  );
}
