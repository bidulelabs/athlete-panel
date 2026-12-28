import { isPublicDemo } from '../../packages/host/src/public-demo';
import { rolePlugins, projectRole } from './role-policy';
import { raceFilter, raceRows, raceTargets } from './race-proposal-rows';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { renewalOffer, verifiedPairing, type RenewalRow } from './renewal';
import { sampleFlag, visibleGrant } from './demo';
import {
  connectionActive,
  proposalDeadline,
  pendingAvailable,
  revisionFields,
  type RevisionColumns,
} from './revisions';
import type { Fragment, ISql } from 'postgres';
import {
  roleScopeSchema,
  agentArchiveInputSchema,
  inboxQuerySchema,
  pendingRaceQuerySchema,
  type InboxQuery,
  agentArchivePageSize,
  type AgentArchivePageInfo,
  type ProposalSummary,
} from '@athlete-panel/contracts';
import { connection, readTransaction, type Transaction } from '../../packages/host/src/db';

type ListedRow = { id: string; pageCount: number | null };

// Current rows and the first archive page share a database snapshot. Later pages
// look up the boundary by ID so PostgreSQL keeps the full timestamp precision.
function selectPageIds(
  sql: ISql,
  table: Fragment,
  filter: Fragment,
  visible: Fragment,
  before?: string,
) {
  const boundary = before
    ? sql`and (created_at, id) < (select created_at, id from ${table} where id = ${before} ${visible})`
    : sql``;
  return sql`select id, (count(*) over ())::int as "pageCount" from ${table}
    where (${filter}) ${visible} ${boundary} order by created_at desc, id desc limit ${agentArchivePageSize}`;
}

function pageInfo(rows: ListedRow[]): AgentArchivePageInfo {
  const remaining = (rows[0]?.pageCount ?? 0) - rows.length;
  return { remaining, nextBefore: remaining > 0 ? rows.at(-1)!.id : null };
}

async function grantList(sql: Transaction, sessionHash?: string, before?: string) {
  const visible = visibleGrant(sql, sql`id`, sessionHash);
  const archive = selectPageIds(
    sql,
    sql`host.grants`,
    sql`revoked or expires_at <= now()`,
    visible,
    before,
  );
  const selected = before
    ? archive
    : sql`select id, null::int as "pageCount" from host.grants
    where not revoked and expires_at > now() ${visible} union all (${archive})`;
  const rows = await sql<
    (ListedRow & RenewalRow & { sample: boolean })[]
  >`select g.id,g.label,g.revoked,g.expires_at as "expiresAt",
    case when s."pageCount" is null then g.scope end as scope,
    case when s."pageCount" is null then g.token_hash end as "tokenHash",
    c.id as pairing, c.approval->'expiresInHours' as hours, ${sampleFlag(sql, sql`g.id`)} as sample, s."pageCount"
    from (${selected}) s join host.grants g using (id) ${verifiedPairing(sql)} and s."pageCount" is null
    order by g.created_at desc, g.id desc`;
  const plugins = rows.some((row) => row.pageCount === null) ? await rolePlugins(sql) : undefined;
  return {
    ...pageInfo(rows.filter((row) => row.pageCount !== null)),
    items: rows.map((row) => {
      const { id, label, expiresAt, revoked, scope, sample } = row;
      const metadata = {
        id,
        label,
        expiresAt: expiresAt.toISOString(),
        ...(sample && { demoSample: true as const }),
      };
      if (row.pageCount !== null || !plugins) return { ...metadata, revoked };
      const saved = roleScopeSchema.safeParse(scope);
      if (!saved.success || saved.data.demo !== isPublicDemo())
        return { ...metadata, revoked: true };
      const renewal = renewalOffer(row);
      return {
        ...metadata,
        revoked: false as const,
        ...(renewal !== undefined && { renewal }),
        role: saved.data.role,
        ...projectRole(saved.data, plugins),
      };
    }),
  };
}

type ProposalGroup = InboxQuery['section'];
type ProposalRow = ListedRow &
  RevisionColumns & {
    sample: boolean;
    connectionEnded: boolean;
    deadline: Date;
    supersededBy: string | null;
    decidedAt: Date | null;
    status: ProposalSummary['status'];
    digest: string;
    createdAt: Date;
    undoneAt: Date | null;
    affectedCount: number;
    dateBounds: ProposalSummary['dateBounds'];
    summary: string;
  };

function proposalIds(sql: ISql, group: ProposalGroup, sessionHash?: string, query?: InboxQuery) {
  const state = {
    pending: sql`status='pending' and ${pendingAvailable(sql)}`,
    past: sql`status in ('applied','rejected')`,
    expired: sql`status='pending' and not (${pendingAvailable(sql)})`,
    superseded: sql`status='superseded'`,
  }[group];
  const search = query?.search
    ? sql`and strpos(lower(coalesce(proposal_title,'') || ' ' || summary), lower(${query.search}))>0`
    : sql``;
  const revisions =
    query?.filter === 'revisions'
      ? sql`and cardinality(replaces)>0`
      : query?.filter === 'originals'
        ? sql`and cardinality(replaces)=0`
        : sql``;
  // Filter the session-visible inbox before pagination. Use the evaluated changes
  // so an update to an existing plan resolves to its race as well as a creation.
  const race = query?.raceId
    ? sql`and (exists (
    select 1 from jsonb_array_elements(changes) c
    where c->>'entity' in ('racePlan', 'raceReview', 'raceLink')
    and coalesce(c#>>'{after,eventId}', c#>>'{before,eventId}')=${query.raceId}
  ) or context#>>'{fuelingEvidence,query,raceId}'=${query.raceId} or (commands->0->>'action'='raceImport.submit' and jsonb_path_query_array(commands,'$[*].rows[*].raceId') ? ${query.raceId}))`
    : sql``;
  const selected = query?.ids ? sql`and id = any(${query.ids}::uuid[])` : sql``;
  return selectPageIds(
    sql,
    sql`host.proposals`,
    sql`${state} ${search} ${revisions} ${selected} ${race}`,
    visibleGrant(sql, sql`grant_id`, sessionHash),
    query?.before,
  );
}

function proposalRows(sql: ISql, selected: Fragment) {
  return sql<ProposalRow[]>`select p.id, ${sampleFlag(sql, sql`p.grant_id`)} as sample,
    p.status='pending' and not ${connectionActive(sql)} as "connectionEnded",
    ${proposalDeadline(sql)} as deadline, case when p.status='pending' and not (${pendingAvailable(sql, false, true)}) then 'expired' else p.status end as status,
    p.proposal_title as title,p.replaces,p.predecessors,p.superseded_by as "supersededBy",p.decided_at as "decidedAt",p.digest, p.created_at as "createdAt", applied_change.undone_at as "undoneAt", p.summary, s."pageCount",
    case when p.context ? 'workoutMatches' then
      case when p.status='applied' then coalesce(jsonb_array_length(p.result->'reviewActions'), jsonb_array_length(p.result->'changes'))
      else coalesce(jsonb_array_length(p.context->'reviewActions'),jsonb_array_length(p.context->'workoutMatches')) end
    when p.context->>'kind'='raceImport' then coalesce((p.result#>>'{receipt,counts,selected}')::int,jsonb_array_length(p.commands#>'{0,rows}')) else coalesce(jsonb_array_length(p.context->'reviewActions'),jsonb_array_length(p.changes)) end + coalesce(jsonb_array_length(case when p.status='applied' then p.result->'deletedFileIds' else p.context#>'{workoutFiles,deleteUnusedFileIds}' end),0) + (select count(*) from jsonb_array_elements(p.commands) c where c->>'action' like 'raceEffort.%')::int as "affectedCount",
    case when p.context->>'kind'='raceImport' then
      (select jsonb_build_object('from',min(date),'to',max(date)) from jsonb_array_elements_text(p.commands#>'{0,dates}') as dates(date))
      else (select jsonb_build_object('from', min(d.date), 'to', max(d.date))
      from jsonb_array_elements(case when p.context ? 'workoutMatches' and p.status='applied' then p.result->'changes' else p.changes end) c
      cross join lateral (values
        (c->>'beforeEffectiveDate'), (c->>'afterEffectiveDate'),
        (case when c->>'entity'='plan' then c#>>'{before,startDate}' end),
        (case when c->>'entity'='plan' then c#>>'{after,startDate}' end),
        (case when c->>'entity'='raceReview' then c#>>'{after,raceDate}' end),
        (case when c->>'entity'='event' then c#>>'{before,date}' end),
        (case when c->>'entity'='event' then c#>>'{after,date}' end),
        (case when c->>'entity'='objective' then c#>>'{before,reviewDate}' end),
        (case when c->>'entity'='objective' then c#>>'{after,reviewDate}' end),
        (case when c->>'entity'='objective' then c#>>'{before,startDate}' end),
        (case when c->>'entity'='objective' then c#>>'{after,startDate}' end),
        (case when c->>'entity'='period' then c#>>'{before,startDate}' end),
        (case when c->>'entity'='period' then c#>>'{after,startDate}' end),
        (case when c->>'entity'='period' then c#>>'{before,endDate}' end),
        (case when c->>'entity'='period' then c#>>'{after,endDate}' end)
      ) d(date)) end as "dateBounds"
    from (${selected}) s join host.proposals p using (id)
    left join host.changes applied_change on applied_change.id = (p.result->>'id')::uuid
    order by p.created_at desc, p.id desc`;
}

function proposalSummary({
  sample,
  connectionEnded,
  deadline,
  title,
  replaces,
  predecessors,
  supersededBy,
  decidedAt,
  id,
  status,
  digest,
  createdAt,
  undoneAt,
  affectedCount,
  dateBounds,
  summary,
}: ProposalRow): ProposalSummary {
  return {
    id,
    ...(sample && { demoSample: true }),
    ...revisionFields({ title, replaces, predecessors }),
    ...(supersededBy && { supersededBy }),
    ...(decidedAt && { decidedAt: decidedAt.toISOString() }),
    status,
    digest,
    createdAt: createdAt.toISOString(),
    expiresAt: deadline.toISOString(),
    ...(connectionEnded && { connectionEnded: true }),
    ...(undoneAt && { undoneAt: undoneAt.toISOString() }),
    affectedCount,
    dateBounds,
    summary,
    warnings: [],
  };
}

export async function readAgentWorkspaceLists(sql: Transaction, sessionHash?: string) {
  // Select both first pages in one snapshot before expanding any proposal changes.
  const [{ items: grants, ...inactiveGrants }, rows, [counts]] = await Promise.all([
    grantList(sql, sessionHash),
    proposalRows(
      sql,
      sql`(${proposalIds(sql, 'pending', sessionHash)}) union all (${proposalIds(sql, 'past', sessionHash)})`,
    ),
    sql<{ expired: number; superseded: number; oldest: Date | null }[]>`select
       count(*) filter(where status='pending' and not (${pendingAvailable(sql)}))::int as expired,
       count(*) filter(where status='superseded')::int as superseded,
       min(${proposalDeadline(sql)}) filter(where status='pending' and ${pendingAvailable(sql)}) as oldest
       from host.proposals p where status in ('pending','superseded') ${visibleGrant(sql, sql`grant_id`, sessionHash)}`,
  ]);
  return {
    grants,
    proposalInbox: {
      expired: counts!.expired,
      superseded: counts!.superseded,
      nextExpiry: counts!.oldest?.toISOString() ?? null,
    },
    proposals: rows.map(proposalSummary),
    pendingProposalsPage: pageInfo(rows.filter((row) => row.status === 'pending')),
    agentArchives: {
      inactiveGrants,
      pastProposals: pageInfo(rows.filter((row) => row.status !== 'pending')),
    },
  };
}

export const noAgentWorkspaceLists: Awaited<ReturnType<typeof readAgentWorkspaceLists>> = {
  grants: [],
  proposalInbox: { expired: 0, superseded: 0, nextExpiry: null },
  proposals: [],
  pendingProposalsPage: { remaining: 0, nextBefore: null },
  agentArchives: {
    inactiveGrants: { remaining: 0, nextBefore: null },
    pastProposals: { remaining: 0, nextBefore: null },
  },
};

export function inactiveGrantsPage(body: unknown, context?: OperationContext) {
  return readTransaction((tx) =>
    grantList(tx, context?.demoSessionHash, agentArchiveInputSchema.parse(body).before),
  );
}

// This is an owner inbox operation. Agent tokens cannot request proposal IDs here.
// Return every affected action for the visible races, independent of inbox pages.
export async function pendingRaces(body: unknown, context?: OperationContext) {
  const { raceIds } = pendingRaceQuerySchema.parse(body);
  const sql = connection();
  const rows = await raceRows(
    sql,
    sql`p.status='pending' and ${pendingAvailable(sql)} ${visibleGrant(sql, sql`p.grant_id`, context?.demoSessionHash)}
     and ${raceFilter(sql, raceIds)}`,
  );
  const trials = await sql<{ raceId: string; proposalId: string; kind: 'rehearsal' }[]>`
    select p.context#>>'{fuelingEvidence,query,raceId}' as "raceId",p.id as "proposalId",'rehearsal' as kind
    from host.proposals p where p.status='pending' and ${pendingAvailable(sql)} ${visibleGrant(sql, sql`p.grant_id`, context?.demoSessionHash)}
    and p.context#>'{fuelingEvidence,query,trial}' is not null
    and p.context#>>'{fuelingEvidence,query,raceId}'=any(${raceIds}::text[]) order by p.created_at desc,p.id desc`;
  const items = [
    ...trials,
    ...rows.flatMap((row) =>
      raceTargets(row.changes, row.commands).flatMap(({ raceId, kind }) =>
        raceId && raceIds.includes(raceId) && kind !== 'pastRace'
          ? [{ raceId, kind, proposalId: row.id }]
          : [],
      ),
    ),
  ];
  // Keep the existing primary action. The stable sort preserves newest first
  // within each action type and leaves every other review independently usable.
  const priority = {
    rehearsal: 4,
    raceFeedback: 0,
    raceResult: 0,
    raceLessons: 1,
    raceLink: 2,
    racePlan: 3,
  };
  return items.sort(
    (a, b) => a.raceId.localeCompare(b.raceId) || priority[a.kind] - priority[b.kind],
  );
}

async function proposalPage(group: ProposalGroup, body: unknown, context?: OperationContext) {
  return inboxPage({ section: group, ...agentArchiveInputSchema.parse(body) }, context);
}
export async function inboxPage(body: unknown, context?: OperationContext) {
  const query = inboxQuerySchema.parse(body);
  const sql = connection();
  const rows = await proposalRows(
    sql,
    proposalIds(sql, query.section, context?.demoSessionHash, query),
  );
  return { ...pageInfo(rows), items: rows.map(proposalSummary) };
}

export function pastProposalsPage(body: unknown, context?: OperationContext) {
  return proposalPage('past', body, context);
}

export function pendingProposalsPage(body: unknown, context?: OperationContext) {
  return proposalPage('pending', body, context);
}
