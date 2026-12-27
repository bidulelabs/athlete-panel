import {
  operationContracts,
  auditSummarySchema,
  actorsWithoutUndo,
  historyPageSize,
} from '@athlete-panel/contracts';
import { connection, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { auditTitle } from './history-title';

type HistoryConnection = Transaction | ReturnType<typeof connection>;

export async function recentChanges(sql: HistoryConnection = connection()) {
  return (await historyPage(sql)).entries;
}

export async function olderChanges(body: unknown) {
  const { before } = operationContracts.training['history-page'].input.parse(body);
  return historyPage(connection(), before);
}

/** Project only metadata. Look up the cursor in SQL to preserve timestamp precision
 * and use the ID as a tiebreaker for matches written by the same transaction. */
export async function historyPage(sql: HistoryConnection, before?: string) {
  const rows = await sql`
    with recent as (select id,created_at,summary,undone_at,actor,changes from host.changes
      ${before ? sql`where (created_at,id) < (select created_at,id from host.changes where id=${before})` : sql``}
      order by created_at desc,id desc limit ${historyPageSize + 1})
    select id,created_at as "createdAt",summary,undone_at as "undoneAt",actor,
      detail.count as "affectedCount",detail.subject,
      case when summary='workout.autoLink' then changes#>>'{0,after,completion,source}' end as provider
    from recent cross join lateral (
      with visible as (
        select c,ordinality,
          coalesce(nullif(c->'before','null'::jsonb),'{}'::jsonb) - array['id','revision'] as before,
          coalesce(nullif(c->'after','null'::jsonb),'{}'::jsonb) - array['id','revision'] as after
        from jsonb_array_elements(changes) with ordinality as items(c,ordinality)
        where c->'before'='null'::jsonb or c->'after'='null'::jsonb
          or (coalesce(nullif(c->'before','null'::jsonb),'{}'::jsonb) - array['id','revision'])
            is distinct from (coalesce(nullif(c->'after','null'::jsonb),'{}'::jsonb) - array['id','revision'])
          or c->'beforeEffectiveDate' is distinct from c->'afterEffectiveDate'
          or (c->>'entity'='workout' and exists (
            select 1 from training.file_history f where f.change_id=recent.id and f.workout_id=c->>'id'
          ))
      )
      select (select count(*)::int from visible) as count,
        (select coalesce(c#>>'{after,title}',c#>>'{before,title}',
          c#>>'{after,displayName}',c#>>'{before,displayName}',
          case when c->>'entity'='raceScenario' then coalesce(c#>>'{after,name}',c#>>'{before,name}') end,
          case when c->>'entity'='period' then 'phase: '||coalesce(c#>>'{after,name}',c#>>'{before,name}') end,
          case when c->>'entity' in ('racePlan','rehearsal','raceReview') then concat_ws(': ',
            case c->>'entity' when 'racePlan' then 'race plan' when 'rehearsal' then 'fueling rehearsal' else 'race review' end,
            (select race.data->>'title' from training.records race where race.kind='event' and not race.deleted
              and race.id=coalesce(c#>>'{after,eventId}',c#>>'{before,eventId}'))) end,
          initcap(c->>'entity'))
        from visible where c->>'entity'=split_part(summary,'.',1)
          and case split_part(summary,'.',2)
            when 'create' then c->'before'='null'::jsonb
            when 'duplicate' then c->'before'='null'::jsonb
            when 'delete' then c->'after'='null'::jsonb else true end
        order by (before - 'order' is distinct from after - 'order') desc,ordinality limit 1) as subject
    ) detail order by created_at desc,id desc`;
  const entries = rows.slice(0, historyPageSize).map((row) =>
    auditSummarySchema.parse({
      id: row.id,
      createdAt: row.createdAt.toISOString(),
      summary: row.summary,
      title: auditTitle(row.summary, row.subject ?? undefined, row.provider),
      undoneAt: row.undoneAt?.toISOString() ?? null,
      ...(actorsWithoutUndo.includes(row.actor) && { undoable: false }),
      affectedCount: row.affectedCount,
    }),
  );
  return { entries, hasMore: rows.length > historyPageSize };
}

/** Owner operation only; the agent bridge exposes no audit-detail or application operation. */
export async function changeDetails(body: unknown) {
  const { id } = operationContracts.training['history-details'].input.parse(body);
  const [row] =
    await connection()`select id,created_at,summary,undone_at,actor,changes from host.changes where id=${id}`;
  assert(row, 'not_found', 'This training change is no longer available.', 404);
  const files = await connection()<
    { workout_id: string }[]
  >`select workout_id from training.file_history where change_id=${id}`;
  return operationContracts.training['history-details'].output.parse({
    ...(files.length && { workoutFileChanges: files.map((f) => f.workout_id) }),
    id: row.id,
    createdAt: row.created_at.toISOString(),
    summary: row.summary,
    undoneAt: row.undone_at?.toISOString() ?? null,
    ...(actorsWithoutUndo.includes(row.actor) && { undoable: false }),
    changes: row.changes,
  });
}
