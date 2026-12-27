import { importDetails, importTargets } from './import-instructions';
import type { ISql, Fragment } from 'postgres';
import type {
  RaceProposalKind,
  RaceProposalStatus,
  RaceProposalTarget,
} from '@athlete-panel/contracts';
import { unexpired } from './revisions';

type TargetChange = {
  entity: string;
  raceId?: string;
  date?: string;
  manual?: boolean;
  draftRef?: string;
  priorPlan?: { id: string; stations: string[]; gear: string[] };
};
export type RaceRow = {
  id: string;
  grantId: string;
  digest: string;
  contextDigest: string;
  comparisonIds?: string[];
  sourceRaceId: string | null;
  created: Date;
  decided: Date | null;
  undone: Date | null;
  status: RaceProposalStatus['status'];
  scope: unknown;
  commands: unknown[];
  createdRaces?: Record<string, string>;
  appliedTargets?: RaceProposalTarget[];
  changes: TargetChange[];
};

// Match the expression index in 008. A key match only narrows candidates.
// Validate all affected races and command permissions before paging or projecting a row.
export function raceKeys(sql: ISql) {
  return sql`(jsonb_path_query_array(changes, '$[*].after.eventId') ||
    jsonb_path_query_array(changes, '$[*].before.eventId') ||
    jsonb_path_query_array(changes, '$[*].after.pastRace.draftRef') ||
    jsonb_path_query_array(changes, '$[*].after.id ? (@ != null)') ||
    jsonb_path_query_array(changes, '$[*].entity') ||
    jsonb_path_query_array(commands, '$[*].action'))`;
}
export const indexedActions: Record<RaceProposalKind, string[]> = {
  racePlan: ['racePlan', 'raceScenario'],
  raceLink: ['raceLink'],
  raceLessons: ['raceReview'],
  raceResult: ['raceReview'],
  raceFeedback: ['raceFeedback.patch'],
  pastRace: ['pastRace.create'],
};
export function raceFilter(sql: ISql, ids?: string[], kind?: RaceProposalKind) {
  const includeImport = !kind || ['raceLink', 'raceResult', 'pastRace'].includes(kind);
  return sql`((${raceKeys(sql)} ?| ${kind ? indexedActions[kind] : Object.values(indexedActions).flat()}::text[]
    ${ids?.length ? sql`and ${raceKeys(sql)} ?| ${ids}::text[]` : sql``})
      ${
        includeImport
          ? sql`or (${raceKeys(sql)} ? 'raceImport.submit'
       ${
         ids?.length
           ? sql`and (jsonb_path_query_array(commands,'$[*].rows[*].raceId') ||
        jsonb_path_query_array(commands,'$[*].rows[*].create.draftRef') ||
        coalesce(jsonb_path_query_array(result,'$.created.*'),'[]'::jsonb)) ?| ${ids}::text[]`
           : sql``
       })`
          : sql``
      })`;
}
// Some owner decisions (notably a link without a download) keep their
// original review deadline after the grant expires. Revocation always wins.
export function activeRaceGrant(sql: ISql) {
  return sql`exists(select 1 from host.grants g where g.id=p.grant_id and not g.revoked and
    (g.expires_at>clock_timestamp() or (
      p.commands->0->>'action' not in ('raceFeedback.patch','raceResult.patch','pastRace.create','raceImport.submit') and
      not exists(select 1 from jsonb_array_elements(p.commands) cmd where cmd->>'action'='raceLink.set' and cmd->>'route' in ('provider','tryGarmin')) and
      not (p.context ? 'fuelingEvidence' or p.context ? 'comparisonEvidence' or p.context ? 'splitEvidence' or p.context#>'{workoutFiles,libraryRevisions}' is not null)
    )))`;
}
export function raceRows(sql: ISql, where: Fragment, limit?: number) {
  return sql<RaceRow[]>`
   select p.id,p.grant_id as "grantId",p.digest,p.context->>'digest' as "contextDigest",p.created_at as created,p.decided_at as decided,
     (select undone_at from host.changes where id=(p.result->>'id')::uuid) as undone,
     case when p.status='pending' and not (${unexpired(sql, false, true)}) then 'expired'
       else p.status end as status,
     p.result->'created' as "createdRaces",p.result->'appliedTargets' as "appliedTargets",
     p.context->'scope' as scope,p.context#>>'{splitEvidence,sourceRaceId}' as "sourceRaceId",p.context#>'{comparisonEvidence,query,raceIds}' as "comparisonIds",p.commands,
     coalesce((select jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
        'entity', c->>'entity',
        'priorPlan', case when c->>'entity'='racePlan' and c#>>'{before,id}' is not null then
          jsonb_build_object('id', c#>>'{before,id}',
            'stations', jsonb_path_query_array(c, '$.before.stations[*].id'),
            'gear', jsonb_path_query_array(c, '$.before.gear[*].id'))
          end,
        'raceId', case when c->>'entity'='event' then c#>>'{after,id}' else coalesce(c#>>'{after,eventId}',c#>>'{before,eventId}') end,
        'draftRef', c#>>'{after,pastRace,draftRef}',
        'manual', (c#>>'{after,provider}'='manual' or c#>>'{before,provider}'='manual'),
        'date', coalesce(c#>>'{after,raceDate}', c#>>'{after,date}', c#>>'{before,date}')
     ))) from jsonb_array_elements(p.changes) c),'[]'::jsonb) as changes
   from host.proposals p where ${where}
   order by p.created_at desc,p.id desc ${limit ? sql`limit ${limit}` : sql``}`;
}

function resultKinds(command: unknown): RaceProposalKind[] {
  if ((command as { action?: string } | undefined)?.action === 'raceFeedback.patch')
    return ['raceFeedback'];
  const result = command as { values?: object; suggestedLessons?: unknown[] } | undefined;
  if (!result?.suggestedLessons?.length) return ['raceResult'];
  return Object.keys(result.values ?? {}).length ? ['raceResult', 'raceLessons'] : ['raceLessons'];
}

export function raceTargets(changes: TargetChange[], commands: unknown[]) {
  const command = importDetails(commands);
  if (command) return importTargets(command);
  const targets: RaceProposalTarget[] = [];
  function add(kind: RaceProposalKind, raceId: string, draftRef?: string) {
    if (!targets.some((t) => t.kind === kind && t.raceId === raceId))
      targets.push({ kind, raceId, ...(draftRef && { draftRef }) });
  }
  for (const change of changes ?? []) {
    const { raceId, entity, draftRef } = change;
    if (!raceId) continue;
    if (entity === 'racePlan' || entity === 'raceScenario') add('racePlan', raceId);
    else if (entity === 'raceLink') add('raceLink', raceId);
    else if (entity === 'event' && draftRef) add('pastRace', raceId, draftRef);
    else if (entity === 'raceReview') {
      const result = commands.find((c) => (c as { raceId?: string }).raceId === raceId);
      for (const kind of resultKinds(result)) add(kind, raceId);
    }
  }
  return targets;
}
