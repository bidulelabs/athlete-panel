import {
  operationContracts,
  planSchema,
  type HistoryScope,
  workoutSchema,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { trainingRepository } from './repository';
import { workoutLinkCandidates } from './activity-matching';
import { resolveCompletion } from './summary';

/** Match both sides of the calendar: the prescribed day and the recorded day. */
export async function calendarTrainingSelection(
  tx: Transaction,
  range: { from: string; to: string },
  visibleActivityIds: string[],
  includePlans: boolean,
  planning?: { planIds: string[]; raceIds?: string[] },
) {
  const rows = await tx<{ kind: 'workout' | 'rehearsal'; id: string }[]>`
    with visible_workouts as (
      select id from training.records where kind='workout' and not deleted
        and data#>>'{schedule,date}' between ${range.from} and ${range.to}
      union
      select w.id from training.records p join training.records w
        on w.data#>>'{schedule,planId}'=p.id
        where p.kind='plan' and not p.deleted and p.data->>'startDate' <= ${range.to}
          and w.kind='workout' and not w.deleted and w.data#>>'{schedule,kind}'='plan'
          and (w.data#>>'{schedule,day}')::integer between
            ${range.from}::date-(p.data->>'startDate')::date+1 and
            ${range.to}::date-(p.data->>'startDate')::date+1
      union
      select id from training.records where kind='workout' and not deleted
        and data#>>'{completion,source}'='manual' and data#>>'{completion,status}' <> 'skipped'
        and data#>>'{completion,performedDate}' between ${range.from} and ${range.to}
      union
      select id from training.records where kind='workout' and not deleted
        and data#>>'{completion,activityId}'=any(${visibleActivityIds}::text[])
      ${
        planning
          ? tx`union select id from training.records where kind='workout' and not deleted and (
        data#>>'{completion,performedDate}' between ${range.from} and ${range.to}
        or data#>>'{schedule,planId}'=any(${planning.planIds}::text[]))`
          : tx``
      }
      ${
        includePlans
          ? tx`union select id from training.records where kind='workout'
        and not deleted and data#>>'{schedule,kind}'='plan'`
          : tx``
      }
    ), related_rehearsals as (
      select r.id,r.data->>'workoutId' as workout_id from training.records r
      where r.kind='rehearsal' and not r.deleted and (
        r.data->>'workoutId' in (select id from visible_workouts) or
        ${planning?.raceIds ? tx`r.data->>'eventId'=any(${planning.raceIds}::text[]) or` : tx``}
        r.data->>'eventId' in (select id from training.records where kind='event' and not deleted
          and data->>'kind'='race' and data->>'date' between ${range.from} and ${range.to}))
    )
    select 'workout' as kind,id from visible_workouts
    union select 'workout',workout_id from related_rehearsals
    union all select 'rehearsal',id from related_rehearsals`;
  return {
    workout: rows.filter((row) => row.kind === 'workout').map((row) => row.id),
    rehearsal: rows.filter((row) => row.kind === 'rehearsal').map((row) => row.id),
  };
}

/** Fueling needs the selected rehearsal parents and permitted manual race
 * links, never every workout or every linked recording in a long history. */
export async function fuelingTrainingSelection(
  tx: Transaction,
  history: HistoryScope | null,
  rehearsalRaceId?: string,
) {
  if (!history?.categories.includes('training')) return { workout: [], rehearsal: [] };
  const races = history.raceHistory;
  const manual = races?.raceIntake?.read && history.categories.includes('activities');
  const rows = await tx<{ workout: string; rehearsal: string | null }[]>`
    select w.id as workout, r.id as rehearsal from training.records w
    left join training.records r on r.kind='rehearsal' and not r.deleted
      and r.data->>'workoutId'=w.id and r.data->>'eventId'=${rehearsalRaceId ?? null}
    where w.kind='workout' and not w.deleted
      and w.data#>>'{completion,performedDate}' between ${history.from ?? '0001-01-01'} and ${history.to}
      and (r.id is not null ${
        manual
          ? tx`or w.id in (
        select data->>'activityId' from training.records where kind='raceLink' and not deleted
        and data->>'provider'='manual'
        ${races.raceIds === 'all' ? tx`` : tx`and data->>'eventId'=any(${races.raceIds})`})`
          : tx``
      })`;
  return {
    workout: rows.map((r) => r.workout),
    rehearsal: rows.flatMap((r) => (r.rehearsal ? [r.rehearsal] : [])),
  };
}

export async function hasSavedWorkouts(tx: Transaction) {
  const [row] = await tx<{ present: boolean }[]>`
    select exists(select 1 from training.records where kind='workout' and not deleted) as present`;
  return row!.present;
}

export function withRecordedCompletions(state: WorkspaceState): WorkspaceState {
  const activities = new Map(state.activities.map((activity) => [activity.id, activity]));
  return {
    ...state,
    workouts: state.workouts.map((workout) =>
      workout.completion?.activityId
        ? { ...workout, completion: resolveCompletion(workout, activities) }
        : workout,
    ),
  };
}

export async function linkCandidates(body: unknown) {
  const activity = operationContracts.training['link-candidates'].input.parse(body);
  return readSnapshot(async (tx) => {
    const plans = await trainingRepository.list('plan', tx);
    const rows = await tx<{ data: unknown }[]>`
      select data from training.records where kind='workout' and not deleted
        and data->>'sport'=${activity.sport} and data#>>'{completion,activityId}' is null
        and data#>>'{completion,status}' is distinct from 'skipped'`;
    return workoutLinkCandidates(
      rows.map(({ data }) => workoutSchema.parse(data)),
      plans.map((p) => planSchema.parse(p)),
      activity,
    );
  });
}
