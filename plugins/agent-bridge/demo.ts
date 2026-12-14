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

export function activeDemoSession(sql: ISql) {
  return isPublicDemo()
    ? sql`and id in (${sampleGrant(sql)} union all ${activeSessionGrants(sql)})`
    : sql``;
}

// The demo runs without a worker. Bound the snapshots and drafts between
// resets under the same domain lock as the insert so excess writes roll back.
export async function checkDemoAgentStorage(tx: Transaction) {
  if (!isPublicDemo()) return;
  const [usage] = await tx<{ allowed: boolean }[]>`select (
    coalesce((select sum(pg_column_size(snapshot)) from agent_bridge.planning_reads),0)
    + coalesce((select sum(pg_column_size(commands) + pg_column_size(changes)
      + pg_column_size(context) + pg_column_size(summary)) from host.proposals),0)
    ) <= ${32 * 1024 * 1024} as allowed`;
  assert(
    usage?.allowed,
    'public_demo_limit',
    'The public demo has reached its agent storage limit. Try again after the next reset.',
    429,
  );
}
