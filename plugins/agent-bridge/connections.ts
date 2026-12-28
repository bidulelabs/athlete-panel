import { approvedGrant, approvedRole, recordDecision } from './role-policy';
import { assertConditionAccess } from '../activity-records/public/server';
import { assertObjectiveAccess } from './objectives';
import { assertBenchmarkAccess } from './benchmark-access';
import { clearInactiveFiles } from './proposal-files';
import { requiredRow } from '../../packages/host/src/rows';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  agentAccessStatusSchema,
  changeWorkoutDatesSchema,
  agentConnectionIdSchema,
  agentConnectionStartSchema,
  agentConnectionStatusSchema,
  type GrantScope,
  type AgentConnectionStatus,
} from '../../packages/contracts/src';
import {
  connection,
  readTransaction,
  transaction,
  type Transaction,
} from '../../packages/host/src/db';
import { canonical, digest, randomToken } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { consumeRequestBudget } from '../../packages/host/src/request-budget';
import { visibleRaceActivities } from '../activity-records/public/server';
import { loadProfile } from '../../instance/services';
import { findRaceEvent } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { grantForToken } from './grant-access';
import { demoGrantFilter } from './demo';

export type ConnectionRow = {
  id: string;
  token_hash: string;
  label: string;
  code: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  grant_id: string | null;
  approval: unknown;
  created_at: Date;
  expires_at: Date;
};

// No grant exists until the signed-in owner approves. The browser never receives the token.
export async function startConnection(body: unknown, client = 'local') {
  await consumeRequestBudget(
    { namespace: 'agent-enrollment', windowSeconds: 600, clientLimit: 5, totalLimit: 30 },
    client,
  );
  const { label } = agentConnectionStartSchema.parse(body);
  return transaction(async (tx) => {
    await tx`delete from agent_bridge.connections c where c.created_at < now() - interval '1 day'
      and not exists (select 1 from host.grants g where g.id=c.grant_id and not g.revoked and g.expires_at > now())`;
    const token = randomToken(),
      id = randomUUID();
    const value = randomBytes(4).toString('hex').toUpperCase();
    const code = `${value.slice(0, 4)}-${value.slice(4)}`;
    const row = requiredRow(
      await tx<
        { expires_at: Date }[]
      >`insert into agent_bridge.connections(id,token_hash,label,code) values(${id},${digest(token)},${label},${code}) returning expires_at`,
    );
    return {
      id,
      token,
      code,
      expiresAt: row.expires_at.toISOString(),
      pollIntervalSeconds: 2 as const,
    };
  });
}

export async function publicStatus(
  row: ConnectionRow,
  tx: Transaction,
  view: 'handoff' | 'owner-receipt' = 'handoff',
): Promise<AgentConnectionStatus> {
  let status: AgentConnectionStatus['status'] = row.status;
  const inspectGrant = view === 'owner-receipt' && status === 'approved';
  if (!inspectGrant && row.expires_at.getTime() <= Date.now()) status = 'expired';
  let role: AgentConnectionStatus['role'];
  let grant: AgentConnectionStatus['grant'] = null;
  if (status === 'approved') {
    const [stored] =
      await tx`select id,label,scope,expires_at,revoked from host.grants where id=${row.grant_id}
        ${demoGrantFilter(tx)}`;
    if (!stored || stored.revoked) status = 'cancelled';
    else if (stored.expires_at.getTime() <= Date.now()) status = 'expired';
    else {
      role = approvedRole(stored.scope).role;
      grant = {
        id: stored.id,
        label: stored.label,
        ...(await approvedGrant(tx, stored.scope)),
        expiresAt: stored.expires_at.toISOString(),
      };
    }
  }
  return agentConnectionStatusSchema.parse({
    ...(view === 'owner-receipt' &&
      status === 'pending' && { reviewedAt: new Date().toISOString() }),
    id: row.id,
    label: row.label,
    expiresAt: row.expires_at.toISOString(),
    status,
    ...(role && { role }),
    grant,
  });
}

export async function inspectConnection(body: unknown, context?: OperationContext) {
  const { id } = agentConnectionIdSchema.parse(body);
  return transaction(async (tx) => {
    const visitor = isPublicDemo()
      ? tx`and (grant_id is null or approval->>'demoSessionHash'=${context?.demoSessionHash ?? null})`
      : tx``;
    const [row] = await tx<
      ConnectionRow[]
    >`select * from agent_bridge.connections where id=${id} ${visitor}`;
    assert(
      row,
      'connection_missing',
      'This connection request is unavailable. Start again from Connect an agent.',
      404,
    );
    return publicStatus(row, tx, 'owner-receipt');
  });
}

// Owner operation only. Compare the saved selection before changing this one field.
// A stale tab must never restore a broader range or revive an expired credential.
export async function changeWorkoutDates(body: unknown) {
  const { id, previous, dates } = changeWorkoutDatesSchema.parse(body);
  assert(!isPublicDemo(), 'forbidden', 'Workout dates cannot be changed in the demo.', 403);
  return transaction(async (tx) => {
    const [row] =
      await tx`select scope from host.grants where id=${id} and not revoked and expires_at>clock_timestamp() for update`;
    assert(row, 'invalid_grant', 'This connection is no longer active.', 403);
    const scope = await approvedGrant(tx, row.scope);
    const planning = scope.planning,
      history = scope.history;
    assert(
      planning?.workoutDates && history && history.categories.includes('training'),
      'forbidden',
      'This approval keeps its original workout dates.',
      403,
    );
    if (canonical(planning.workoutDates) === canonical(dates)) return { ok: true };
    assert(
      canonical(planning.workoutDates) === canonical(previous),
      'stale_grant',
      'Workout dates changed. Refresh the connection before editing.',
      409,
    );
    assert(
      (!history.from || (dates.from && dates.from >= history.from)) &&
        (!planning.to || (dates.to && dates.to <= planning.to)),
      'out_of_scope',
      'Choose dates within the original history and planning limits.',
      403,
    );
    const updated = { ...approvedRole(row.scope), decisionId: randomUUID(), workoutDates: dates };
    await recordDecision(tx, id, updated, 'workout-dates');
    const changed =
      await tx`update host.grants set scope=${tx.json(updated)} where id=${id} and not revoked and expires_at>clock_timestamp()`;
    assert(changed.count === 1, 'invalid_grant', 'This connection is no longer active.', 403);
    return { ok: true };
  });
}

// Projection determines capabilities. Validate the selected resources against
// current records both at preview and under the approval lock.
export async function validateRoleResources(scope: GrantScope, tx: Transaction, today: string) {
  const h = scope.history;
  if (h?.conditions) await assertConditionAccess(tx, scope);
  if (h?.activityComparisons) {
    const selection = h.activityComparisons.recordings;
    if (selection !== 'all') {
      const rows = await visibleRaceActivities(
        tx,
        selection.map((r) => r.id),
      );
      assert(
        rows.length === selection.length &&
          rows.every((a) => (!h.from || a.localDate >= h.from) && a.localDate <= h.to),
        'invalid_scope',
        'Choose recordings within shared dates.',
        400,
      );
    }
  }
  if (scope.planning?.objectives) await assertObjectiveAccess(tx, scope);
  if (h?.benchmarks) await assertBenchmarkAccess(tx, scope);
  if (h?.raceHistory) {
    const read = h.raceHistory;
    if (read.raceIds !== 'all')
      for (const id of read.raceIds) {
        const event = await findRaceEvent(id, tx);
        assert(
          event && event.date >= read.from && event.date <= read.to,
          'invalid_race',
          'Choose races within the approved history dates.',
          400,
        );
      }
  }
  const raceIds = scope.planning?.raceIds;
  if (!raceIds) return;
  const races = await Promise.all(raceIds.map((raceId) => findRaceEvent(raceId, tx)));
  assert(
    races.every((race) => race && race.date >= today),
    'invalid_race',
    'Choose races that take place today or later.',
    400,
  );
}

export async function denyConnection(body: unknown) {
  const { id } = agentConnectionIdSchema.parse(body);
  return transaction(async (tx) => {
    const [row] = await tx<
      ConnectionRow[]
    >`select * from agent_bridge.connections where id=${id} for update`;
    assert(row, 'connection_missing', 'This connection request is unavailable.', 404);
    assert(
      row.status === 'pending' || row.status === 'denied',
      'connection_unavailable',
      'This connection request is no longer pending.',
      409,
    );
    await tx`update agent_bridge.connections set status='denied' where id=${id}`;
    return publicStatus({ ...row, status: 'denied' }, tx);
  });
}

// Recheck a saved credential independently of the short-lived pairing handoff.
export async function accessForToken(token: string) {
  return readTransaction(async (tx) => {
    const row = await grantForToken(token, tx);
    return agentAccessStatusSchema.parse({
      grant: {
        id: row.id,
        label: row.label,
        ...(await approvedGrant(tx, row.scope)),
        expiresAt: row.expires_at.toISOString(),
      },
      today: todayInTimeZone((await loadProfile(tx))?.timezone),
    });
  });
}

export async function pollConnection(token: string) {
  // Polling does not acquire the domain write lock. A concurrent approval is observed on the next poll.
  const sql = connection();
  return sql.begin(async (tx) => {
    const [row] = await tx<
      ConnectionRow[]
    >`select * from agent_bridge.connections where token_hash=${digest(token)} for update`;
    assert(
      row,
      'connection_missing',
      'This connection request is unavailable. Start again from Connect an agent.',
      401,
    );
    const [allowed] =
      await tx`update agent_bridge.connections set last_polled_at=now() where id=${row.id} and (last_polled_at is null or last_polled_at < now() - interval '1 second') returning id`;
    // Return a status instead of throwing so the last poll timestamp commits.
    if (!allowed) return { status: 'slow_down' as const };
    return publicStatus(row, tx);
  });
}

export async function cancelConnection(token: string) {
  const tokenHash = digest(token);
  // Keep unknown tokens off the domain lock. Pairing and grant lifetimes differ.
  const [candidate] = await connection()`
    select 1 from agent_bridge.connections where token_hash=${tokenHash} and status in ('pending','approved')
    union all
    select 1 from host.grants where token_hash=${tokenHash} and not revoked
    limit 1`;
  if (!candidate) return { ok: true };
  return transaction(async (tx) => {
    await tx`update agent_bridge.connections set status='cancelled'
      where token_hash=${tokenHash} and status in ('pending','approved')`;
    await tx`update host.grants set revoked=true where token_hash=${tokenHash} and not revoked`;
    await clearInactiveFiles(tx);
    return { ok: true };
  });
}
