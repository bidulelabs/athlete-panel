import { randomUUID } from 'node:crypto';
import type { Activity, Workout } from '@athlete-panel/contracts';
import { loadWorkspace, persistChanges } from '../../instance/services';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { addDays } from '../training/public/shared';
import { relinkRide } from '../training/public/server';
import { recordsRepository } from './repository';
import { conflict, matches, originals } from './ride-pairs';
import { possibleRideMatch, uniqueRideMatches } from './ride-matching';

function adjacentDays(day: string) {
  return [addDays(day, -1), day, addDays(day, 1)];
}

// Only pair a new source with an existing completion. A recorded decision,
// including Undo or Keep separate, always takes precedence over inference.
async function autoPair(
  tx: Transaction,
  workouts: Workout[],
  workout: Workout,
  trainer: Activity,
  watch: Activity,
) {
  const completion = workout.completion;
  if (workout.sport !== 'cycling' || !completion?.activityId) return false;
  const pairs = await matches(tx, [trainer.id, watch.id]);
  if (
    pairs.some((p) => p.trainer_id === trainer.id && p.watch_id === watch.id) ||
    conflict(workouts, workout, trainer, watch, pairs)
  )
    return false;
  const original = completion.activityId === trainer.id ? 'trainer' : 'garmin';
  await tx`insert into activity_records.trainer_matches
 (trainer_id,watch_id,combined,auto_workout_id,auto_source,auto_link_method,notice_id)
 values(${trainer.id},${watch.id},true,${workout.id},${original},${completion.linkMethod ?? null},${randomUUID()})`;
  const [ride] = await recordsRepository.select('activity', { ids: [trainer.id] }, tx);
  assert(ride && 'sport' in ride, 'STALE_REVISION', 'The combined ride is unavailable.', 409);
  const method = original === 'trainer' ? (completion.linkMethod ?? null) : 'automatic';
  await persistChanges([relinkRide(workout, ride, method)], tx);
  await tx`update activity_records.history_version set revision=revision+1 where singleton`;
  return true;
}

/** Called only for first imports after a complete, verified Garmin scan. */
export async function pairImportedGarminRides(tx: Transaction, day: string, ids: string[]) {
  const held = new Set<string>();
  let linked = 0;
  if (!ids.length) return { linked, held };
  const nearby = await originals(tx, [], adjacentDays(day));
  const trainers = nearby.filter((a) => a.provider === 'trainer');
  const incoming = nearby.filter((a) => a.provider === 'garmin' && ids.includes(a.id));
  if (!trainers.length || !incoming.length) return { linked, held };
  const { workouts } = await loadWorkspace(tx, undefined, { records: 'linked' });
  const completed = new Map(
    workouts
      .filter((w) => w.sport === 'cycling' && w.completion?.activityId)
      .map((w) => [w.completion!.activityId, w]),
  );
  // Don't let ordinary same-day matching assign an ambiguous duplicate to a
  // different planned ride while the athlete is deciding.
  // A pair the owner already separated no longer makes a ride ambiguous.
  const decisions = await matches(
    tx,
    incoming.map((w) => w.id),
  );
  const separated = new Set(
    decisions.filter((p) => !p.combined).map((p) => p.trainer_id + ':' + p.watch_id),
  );
  for (const watch of incoming)
    if (
      trainers.some(
        (t) =>
          completed.has(t.id) &&
          !separated.has(t.id + ':' + watch.id) &&
          possibleRideMatch(t, watch),
      )
    )
      held.add(watch.id);
  for (const { trainer, watch } of uniqueRideMatches(nearby)) {
    const w = completed.get(trainer.id);
    if (w && held.has(watch.id) && (await autoPair(tx, workouts, w, trainer, watch))) linked++;
  }
  return { linked, held };
}

/** Garmin already owns the completion when an offline Trainer save arrives. */
export async function pairSavedTrainer(
  tx: Transaction,
  trainer: Activity,
  workouts: Workout[],
  target?: string,
) {
  const linked = workouts.filter(
    (w) =>
      w.completion?.source === 'garmin' && w.sport === 'cycling' && (!target || target === w.id),
  );
  if (!linked.length) return false;
  const nearby = await originals(tx, [], adjacentDays(trainer.localDate));
  const match = uniqueRideMatches(nearby).find((p) => p.trainer.id === trainer.id);
  if (!match) return false;
  const w = linked.find((w) => w.completion?.activityId === match.watch.id);
  return w ? autoPair(tx, workouts, w, trainer, match.watch) : false;
}
