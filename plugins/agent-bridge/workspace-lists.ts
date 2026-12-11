import type { Fragment, ISql } from 'postgres';
import {
  agentArchiveInputSchema,
  agentArchivePageSize,
  grantScopeSchema,
  proposalExpiresAt,
  type AgentArchivePageInfo,
  type ProposalSummary,
} from '@athlete-panel/contracts';
import { connection, type Transaction } from '../../packages/host/src/db';

type ListedRow = { id: string; pageCount: number | null };

// Current rows and the first archive page share a database snapshot. Later pages
// look up the boundary by ID so PostgreSQL keeps the full timestamp precision.
function selectPageIds(sql: ISql, table: Fragment, filter: Fragment, before?: string) {
  const boundary = before
    ? sql`and (created_at, id) < (select created_at, id from ${table} where id = ${before})`
    : sql``;
  return sql`select id, (count(*) over ())::int as "pageCount" from ${table}
    where (${filter}) ${boundary} order by created_at desc, id desc limit ${agentArchivePageSize}`;
}

function pageInfo(rows: ListedRow[]): AgentArchivePageInfo {
  const remaining = (rows[0]?.pageCount ?? 0) - rows.length;
  return { remaining, nextBefore: remaining > 0 ? rows.at(-1)!.id : null };
}

async function grantList(sql: ISql, before?: string) {
  const archive = selectPageIds(sql, sql`host.grants`, sql`revoked or expires_at <= now()`, before);
  const selected = before
    ? archive
    : sql`select id, null::int as "pageCount" from host.grants
    where not revoked and expires_at > now() union all (${archive})`;
  const rows = await sql<
    (ListedRow & {
      label: string;
      expiresAt: Date;
      revoked: boolean;
      scope: unknown;
    })[]
  >`select g.id, g.label, g.expires_at as "expiresAt", g.revoked, g.scope, s."pageCount"
    from (${selected}) s join host.grants g using (id) order by g.created_at desc, g.id desc`;
  return {
    ...pageInfo(rows.filter((row) => row.pageCount !== null)),
    items: rows.map(({ id, label, expiresAt, revoked, scope }) => ({
      id,
      label,
      expiresAt: expiresAt.toISOString(),
      revoked,
      ...grantScopeSchema.parse(scope),
    })),
  };
}

type ProposalGroup = 'pending' | 'past';
type ProposalRow = ListedRow & {
  status: ProposalSummary['status'];
  digest: string;
  createdAt: Date;
  undoneAt: Date | null;
  affectedCount: number;
  dateBounds: ProposalSummary['dateBounds'];
  summary: string;
};

function proposalIds(sql: ISql, group: ProposalGroup, before?: string) {
  const filter = group === 'pending' ? sql`status = 'pending'` : sql`status <> 'pending'`;
  return selectPageIds(sql, sql`host.proposals`, filter, before);
}

function proposalRows(sql: ISql, selected: Fragment) {
  return sql<
    ProposalRow[]
  >`select p.id, p.status, p.digest, p.created_at as "createdAt", applied_change.undone_at as "undoneAt", p.summary, s."pageCount",
    jsonb_array_length(p.changes) as "affectedCount",
    (select jsonb_build_object('from', min(d.date), 'to', max(d.date))
      from jsonb_array_elements(p.changes) c
      cross join lateral (values
        (c->>'beforeEffectiveDate'), (c->>'afterEffectiveDate'),
        (case when c->>'entity'='plan' then c#>>'{before,startDate}' end),
        (case when c->>'entity'='plan' then c#>>'{after,startDate}' end),
        (case when c->>'entity'='event' then c#>>'{before,date}' end),
        (case when c->>'entity'='event' then c#>>'{after,date}' end),
        (case when c->>'entity'='period' then c#>>'{before,startDate}' end),
        (case when c->>'entity'='period' then c#>>'{after,startDate}' end),
        (case when c->>'entity'='period' then c#>>'{before,endDate}' end),
        (case when c->>'entity'='period' then c#>>'{after,endDate}' end)
      ) d(date)) as "dateBounds"
    from (${selected}) s join host.proposals p using (id)
    left join host.changes applied_change on applied_change.id = (p.result->>'id')::uuid
    order by p.created_at desc, p.id desc`;
}

function proposalSummary({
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
    status,
    digest,
    createdAt: createdAt.toISOString(),
    expiresAt: proposalExpiresAt(createdAt),
    ...(undoneAt && { undoneAt: undoneAt.toISOString() }),
    affectedCount,
    dateBounds,
    summary,
    warnings: [],
  };
}

export async function readAgentWorkspaceLists(sql: Transaction) {
  // Select both first pages in one snapshot before expanding any proposal changes.
  const [{ items: grants, ...inactiveGrants }, rows] = await Promise.all([
    grantList(sql),
    proposalRows(
      sql,
      sql`(${proposalIds(sql, 'pending')}) union all (${proposalIds(sql, 'past')})`,
    ),
  ]);
  return {
    grants,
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
  proposals: [],
  pendingProposalsPage: { remaining: 0, nextBefore: null },
  agentArchives: {
    inactiveGrants: { remaining: 0, nextBefore: null },
    pastProposals: { remaining: 0, nextBefore: null },
  },
};

export function inactiveGrantsPage(body: unknown) {
  return grantList(connection(), agentArchiveInputSchema.parse(body).before);
}

async function proposalPage(group: ProposalGroup, body: unknown) {
  const sql = connection();
  const rows = await proposalRows(
    sql,
    proposalIds(sql, group, agentArchiveInputSchema.parse(body).before),
  );
  return { ...pageInfo(rows), items: rows.map(proposalSummary) };
}

export function pastProposalsPage(body: unknown) {
  return proposalPage('past', body);
}

export function pendingProposalsPage(body: unknown) {
  return proposalPage('pending', body);
}
