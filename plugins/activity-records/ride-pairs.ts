import {
  activitySchema,
  canLinkSport,
  type Workout,
  type Activity,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
export type Decision = {
  trainer_id: string;
  watch_id: string;
  combined: boolean;
  auto_workout_id: string | null;
  auto_source: 'trainer' | 'garmin' | null;
  auto_link_method: 'automatic' | 'manual' | null;
};
// The workspace projection deliberately hides combined Garmin records. Only
// private pairing code reads the original pair, including Trainer's saved metrics.
export async function originals(tx: Transaction, ids: string[], days: string[] = []) {
  const rows = await tx<{ data: unknown }[]>`
 select r.data || coalesce(t.metrics,'{}'::jsonb) as data
 from activity_records.records r
 left join activity_records.trainer_rides t on t.activity_id=r.id
 where r.kind='activity' and not r.deleted and r.data->>'sport'='cycling'
 and (r.data->>'provider'='garmin' or (r.data->>'provider'='trainer' and t.activity_id is not null))
 and (r.id=any(${ids}) or r.data->>'localDate'=any(${days}::text[]))
 order by r.data->>'startedAt',r.id`;
  return rows.map((row) => activitySchema.parse(row.data));
}
export async function matches(tx: Transaction, ids: string[]) {
  return tx<
    Decision[]
  >`select trainer_id,watch_id,combined,auto_workout_id,auto_source,auto_link_method from activity_records.trainer_matches
 where trainer_id=any(${ids}) or watch_id=any(${ids})`;
}
export function conflict(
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
