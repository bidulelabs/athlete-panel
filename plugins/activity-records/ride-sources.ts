import {
  activitySchema,
  canLinkSport,
  operationContracts,
  type Activity,
  type Workout,
  type OperationOutput,
} from '@athlete-panel/contracts';
import { loadWorkspace, persistChanges } from '../../instance/services';
import { readSnapshot, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { relinkRide } from '../training/public/server';
import { possibleRideMatch, requireOwner } from './trainer';
import { recordsRepository } from './repository';

const contracts = operationContracts['activity-records'];
type Ref = { id: string; expectedRevision: number };
type Sources = OperationOutput<'activity-records', 'ride-sources'>;
type Decision = { trainer_id: string; watch_id: string; combined: boolean };

async function linked(tx: Transaction, ref: Ref) {
  const { workouts } = await loadWorkspace(tx, undefined, { records: 'linked' });
  const workout = workouts.find((w) => w.id === ref.id);
  const id = workout?.completion?.activityId;
  assert(
    workout && workout.sport === 'cycling' && workout.revision === ref.expectedRevision && id,
    'STALE_REVISION',
    'Reopen the cycling workout to review its recordings.',
    409,
  );
  return { workout, id, workouts };
}

// The workspace projection deliberately hides combined Garmin records. Only
// this owner review reads the original pair, including Trainer's saved metrics.
async function originals(tx: Transaction, ids: string[], day?: string) {
  const rows = await tx<{ data: unknown }[]>`
 select r.data || coalesce(t.metrics,'{}'::jsonb) as data
 from activity_records.records r
 left join activity_records.trainer_rides t on t.activity_id=r.id
 where r.kind='activity' and not r.deleted and r.data->>'sport'='cycling'
 and (r.data->>'provider'='garmin' or (r.data->>'provider'='trainer' and t.activity_id is not null))
 and (r.id=any(${ids}) ${day ? tx`or r.data->>'localDate'=${day}` : tx``})
 order by r.data->>'startedAt',r.id`;
  return rows.map((row) => activitySchema.parse(row.data));
}
async function matches(tx: Transaction, ids: string[]) {
  return tx<Decision[]>`select trainer_id,watch_id,combined from activity_records.trainer_matches
 where trainer_id=any(${ids}) or watch_id=any(${ids})`;
}
function conflict(
  workouts: Workout[],
  w: Workout,
  trainer: Activity,
  watch: Activity,
  pairs: Decision[],
) {
  const other = workouts.find(
    (x) =>
      x.id !== w.id &&
      (x.completion?.activityId === trainer.id || x.completion?.activityId === watch.id),
  );
  if (other) return 'Already linked to “' + other.title + '”. Review that workout first.';
  if (!canLinkSport(w, trainer)) return 'Trainer sport does not match this workout.';
  if (pairs.some((m) => m.combined && m.watch_id === watch.id && m.trainer_id !== trainer.id))
    return 'Garmin is already combined with a different Trainer ride.';
  if (pairs.some((m) => m.combined && m.trainer_id === trainer.id && m.watch_id !== watch.id))
    return 'Trainer already has another watch recording. Review that pair first.';
  return null;
}
function choiceState(
  pair: Decision | undefined,
  suggested: boolean,
): Sources['choices'][number]['state'] {
  if (pair) return pair.combined ? 'linked' : 'separate';
  return suggested ? 'suggested' : 'available';
}
export function rideSources(body: unknown, context: OperationContext) {
  requireOwner(context);
  const input = contracts['ride-sources'].input.parse(body);
  return readSnapshot(async (tx) => {
    const { id, workout, workouts } = await linked(tx, input.workout);
    const links = await matches(tx, [id]);
    const paired = links.filter((m) => m.combined && m.trainer_id === id).map((m) => m.watch_id);
    const [base] = await originals(tx, [id]);
    assert(base, 'NOT_FOUND', 'Select a Trainer or Garmin cycling activity.', 404);
    const day = input.date ?? base.localDate;
    const nearby = input.date
      ? []
      : await tx<
          { id: string }[]
        >`select id from activity_records.records where kind='activity' and not deleted and data->>'sport'='cycling' and data->>'localDate' in ((${day}::date-1)::text,(${day}::date+1)::text)`;
    const options = await originals(tx, [...paired, ...nearby.map((a) => a.id)], day);
    const pairs = await matches(tx, [id, ...options.map((a) => a.id)]);
    const choices: Sources['choices'] = [];
    for (const activity of options) {
      if (activity.provider === base.provider) continue;
      const [trainer, watch] = base.provider === 'trainer' ? [base, activity] : [activity, base];
      const pair = links.find((m) => m.trainer_id === trainer.id && m.watch_id === watch.id);
      const suggested = possibleRideMatch(trainer, watch);
      if (!pair?.combined && activity.localDate !== day && !suggested) continue;
      choices.push({
        activity,
        state: choiceState(pair, suggested),
        canKeepGarmin:
          canLinkSport(workout, watch) &&
          !pairs.some((m) => m.combined && m.trainer_id === trainer.id && m.watch_id !== watch.id),
        conflict: pair?.combined ? null : conflict(workouts, workout, trainer, watch, pairs),
      });
    }
    const rank = { linked: 0, suggested: 1, available: 2, separate: 3 };
    choices.sort((a, b) => rank[a.state] - rank[b.state]);
    return { primary: base, choices };
  });
}
export function changeRideSources(body: unknown, context: OperationContext) {
  requireOwner(context);
  const input = contracts['change-ride-sources'].input.parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'ride.sources', input }, async () => {
      const { workout, id, workouts } = await linked(tx, input.workout);
      const ids = [input.trainer.id, input.garmin.id];
      const rows = await originals(tx, ids);
      const trainer = rows.find((a) => a.provider === 'trainer' && a.id === input.trainer.id);
      const watch = rows.find((a) => a.provider === 'garmin' && a.id === input.garmin.id);
      assert(
        ids.includes(id) &&
          trainer &&
          watch &&
          trainer.revision === input.trainer.expectedRevision &&
          watch.revision === input.garmin.expectedRevision,
        'STALE_REVISION',
        'Review the updated recordings.',
        409,
      );
      const pairs = await matches(tx, ids);
      const removing = input.action === 'remove-trainer' || input.action === 'remove-garmin';
      const combined = pairs.some(
        (m) => m.trainer_id === trainer.id && m.watch_id === watch.id && m.combined,
      );
      assert(
        removing === combined && (!removing || id === trainer.id),
        'STALE_REVISION',
        'Review the current pair.',
        409,
      );
      if (input.action !== 'keep-separate') {
        const problem = conflict(
          workouts,
          workout,
          trainer,
          watch,
          input.action === 'remove-garmin' ? pairs.filter((m) => m.watch_id === watch.id) : pairs,
        );
        assert(!problem, 'ALREADY_LINKED', problem ?? 'Recording already linked.', 409);
      }
      await tx`insert into activity_records.trainer_matches(trainer_id,watch_id,combined)
     values(${trainer.id},${watch.id},${input.action === 'combine'})
     on conflict(trainer_id,watch_id) do update set combined=excluded.combined`;
      if (input.action !== 'keep-separate') {
        const keep = input.action === 'remove-trainer' ? watch.id : trainer.id;
        const [ride] = await recordsRepository.select('activity', { ids: [keep] }, tx);
        assert(ride && 'sport' in ride, 'STALE_REVISION', 'Recording unavailable.', 409);
        await persistChanges([relinkRide(workout, ride)], tx);
        await tx`update activity_records.history_version set revision=revision+1 where singleton`;
      }
      return { ok: true };
    }),
  );
}
