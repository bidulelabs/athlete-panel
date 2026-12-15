import type { Fragment, ISql } from 'postgres';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';

// The seed has no browser session. Only this explicitly registered grant can
// supply a shared proposal, even after old connection requests are pruned.
function sampleGrant(sql: ISql) {
  return sql`select (value->>'id')::uuid from host.settings where key='demoAgentGrant'`;
}

function activeSessionGrants(sql: ISql) {
  return sql`select c.grant_id from agent_bridge.connections c
    join host.sessions s on s.token_hash=c.approval->>'demoSessionHash'
    where s.expires_at>clock_timestamp()`;
}

function ownedGrants(sql: ISql, sessionHash?: string) {
  return sql`${activeSessionGrants(sql)} and s.token_hash=${sessionHash ?? null}`;
}

export function sampleFlag(sql: ISql, grant: Fragment) {
  return isPublicDemo() ? sql`${grant} in (${sampleGrant(sql)})` : sql`false`;
}

export function visibleGrant(sql: ISql, grant: Fragment, sessionHash?: string) {
  return isPublicDemo()
    ? sql`and ${grant} in (${sampleGrant(sql)} union all ${ownedGrants(sql, sessionHash)})`
    : sql``;
}

// Check every target before idempotency lookup, including on retries and bulk rejection.
export async function requireDemoOwnership(
  tx: Transaction,
  target: 'grant' | 'proposal',
  ids: string[],
  sessionHash?: string,
) {
  if (!isPublicDemo()) return;
  const owned = ownedGrants(tx, sessionHash);
  const eligible =
    target === 'grant' ? owned : tx`select id from host.proposals where grant_id in (${owned})`;
  const rows =
    await tx`select id from unnest(${ids}::uuid[]) as targets(id) where id in (${eligible})`;
  assert(
    rows.length === ids.length,
    'public_demo_restricted',
    'Only the demo session that approved this agent can make that change.',
    403,
  );
}

// Restrict host.grants to the seeded example and grants approved by a live demo session.
export function demoGrantFilter(sql: ISql) {
  return isPublicDemo()
    ? sql`and id in (${sampleGrant(sql)} union all ${activeSessionGrants(sql)})`
    : sql``;
}

// The demo runs without a worker. Bound the snapshots and drafts between
// resets under the same domain lock as the insert so excess writes roll back.
export async function checkDemoAgentStorage(tx: Transaction, grantId: string) {
  if (!isPublicDemo()) return;
  // Count every grant approved by this visitor together, including earlier connections.
  const [usage] = await tx<{ shared: boolean; visitor: boolean }[]>`
    with sizes as (
      select grant_id, sum(pg_column_size(snapshot)) as bytes
        from agent_bridge.planning_reads group by grant_id
      union all
      select p.grant_id, sum(pg_column_size(p.commands) + pg_column_size(p.changes)
        + pg_column_size(p.context) + pg_column_size(p.summary)
        + coalesce(pg_column_size(d.decision),0)) as bytes
        from host.proposals p left join agent_bridge.coaching_decisions d on d.proposal_id=p.id
        group by p.grant_id
    ), related as (
      select grant_id from agent_bridge.connections where approval->>'demoSessionHash' = (
        select approval->>'demoSessionHash' from agent_bridge.connections where grant_id=${grantId}
      )
    )
    select coalesce(sum(bytes),0) <= ${32 * 1024 * 1024} as shared,
      coalesce(sum(bytes) filter (where grant_id=${grantId} or grant_id in (select grant_id from related)),0)
        <= ${8 * 1024 * 1024} as visitor
    from sizes`;
  assert(
    usage?.visitor,
    'public_demo_limit',
    'This demo session has reached its 8 MiB agent storage limit. Try again after the next reset.',
    429,
  );
  assert(
    usage.shared,
    'public_demo_limit',
    'The public demo has reached its agent storage limit. Try again after the next reset.',
    429,
  );
}
