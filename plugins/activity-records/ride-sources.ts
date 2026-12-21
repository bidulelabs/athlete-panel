import { canLinkSport, operationContracts, type OperationOutput } from '@athlete-panel/contracts';
import { loadWorkspace, persistChanges } from '../../instance/services';
import { readSnapshot, transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { addDays } from '../training/public/shared';
import { relinkRide } from '../training/public/server';
import { requireOwner } from './trainer';
import { possibleRideMatch } from './ride-matching';
import { originals, matches, conflict, type Decision } from './ride-pairs';
import { recordsRepository } from './repository';

const contracts = operationContracts['activity-records'];
type Ref = { id: string; expectedRevision: number };
type Sources = OperationOutput<'activity-records', 'ride-sources'>;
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

function automaticSource(pair: Decision | undefined, workoutId: string) {
  return pair?.auto_workout_id === workoutId && pair.auto_source
    ? { original: pair.auto_source }
    : {};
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
    const nearby = input.date ? [day] : [addDays(day, -1), day, addDays(day, 1)];
    const options = await originals(tx, paired, nearby);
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
        ...automaticSource(pair, workout.id),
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
function restoredMethod(
  pairs: Decision[],
  trainerId: string,
  watchId: string,
  workoutId: string,
  provider: string,
) {
  const prior = pairs.find(
    (m) => m.trainer_id === trainerId && m.watch_id === watchId && m.auto_workout_id === workoutId,
  );
  return prior?.auto_source === provider ? prior.auto_link_method : 'manual';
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
      const pair = pairs.find((m) => m.trainer_id === trainer.id && m.watch_id === watch.id);
      // Keeping a pair separate changes neither activity revision nor the workout.
      const current = choiceState(pair, possibleRideMatch(trainer, watch));
      assert(
        input.expectedState === current &&
          removing === (current === 'linked') &&
          (!removing || id === trainer.id),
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
     on conflict(trainer_id,watch_id) do update set combined=excluded.combined,auto_workout_id=null,auto_source=null,auto_link_method=null,notice_id=null`;
      if (input.action !== 'keep-separate') {
        const keep = input.action === 'remove-trainer' ? watch.id : trainer.id;
        const [ride] = await recordsRepository.select('activity', { ids: [keep] }, tx);
        assert(ride && 'sport' in ride, 'STALE_REVISION', 'Recording unavailable.', 409);
        const method = restoredMethod(pairs, trainer.id, watch.id, workout.id, ride.provider);
        await persistChanges([relinkRide(workout, ride, method)], tx);
        await tx`update activity_records.history_version set revision=revision+1 where singleton`;
      }
      return { ok: true };
    }),
  );
}

// The worker may finish while the browser is closed. Only show decisions that
// still describe the current workout, and send current revisions for Undo.
export function rideLinkNotices(body: unknown, context: OperationContext) {
  requireOwner(context);
  contracts['ride-link-notices'].input.parse(body);
  return readSnapshot(async (tx) => {
    const pending = await tx<
      {
        trainer_id: string;
        watch_id: string;
        auto_workout_id: string;
        auto_source: 'trainer' | 'garmin';
        notice_id: string;
      }[]
    >`
 select trainer_id,watch_id,auto_workout_id,auto_source,notice_id
 from activity_records.trainer_matches where notice_id is not null and combined order by notice_id`;
    if (!pending.length) return [];
    const { workouts } = await loadWorkspace(tx, undefined, { records: 'linked' });
    const activities = await originals(
      tx,
      pending.flatMap((p) => [p.trainer_id, p.watch_id]),
    );
    const ref = (a: { id: string; revision: number }) => ({
      id: a.id,
      expectedRevision: a.revision,
    });
    return pending
      .flatMap((p) => {
        const w = workouts.find(
          (w) => w.id === p.auto_workout_id && w.completion?.activityId === p.trainer_id,
        );
        const trainer = activities.find((a) => a.id === p.trainer_id);
        const garmin = activities.find((a) => a.id === p.watch_id);
        if (!w || !trainer || !garmin) return [];
        return [
          {
            noticeId: p.notice_id,
            title: w.title,
            date: trainer.localDate,
            workout: ref(w),
            trainer: ref(trainer),
            garmin: ref(garmin),
            original: p.auto_source,
          },
        ];
      })
      .sort((a, b) => b.date.localeCompare(a.date));
  });
}

export function dismissRideLink(body: unknown, context: OperationContext) {
  requireOwner(context);
  const input = contracts['dismiss-ride-link'].input.parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'ride.dismiss', input }, async () => {
      await tx`update activity_records.trainer_matches set notice_id=null where notice_id=${input.noticeId}`;
      return { ok: true };
    }),
  );
}
