import { approvedGrant, isRoleGrant, recordDecision } from './role-policy';
import { assertConditionAccess } from '../activity-records/public/server';
import { assertObjectiveAccess } from './objectives';
import { assertBenchmarkAccess } from './benchmark-access';
import { clearInactiveFiles } from './proposal-files';
import { requiredRow } from '../../packages/host/src/rows';
import { randomBytes, randomUUID } from 'node:crypto';
import {
  agentAccessStatusSchema,
  changeWorkoutDatesSchema,
  canShareRaceProposalStatus,
  agentConnectionIdSchema,
  agentConnectionStartSchema,
  requestedWorkoutLogSchema,
  agentConnectionStatusSchema,
  historicalScope,
  type GrantScope,
  planningScope,
  type AgentConnectionStatus,
  type RequestedWorkoutLog,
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
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { isRaceAnalysisEnabled } from '../../instance/race-context';
import { findRaceEvent } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { grantForToken } from './race-access';
import { demoGrantFilter } from './demo';

export type ConnectionRow = {
  id: string;
  token_hash: string;
  label: string;
  code: string;
  status: 'pending' | 'approved' | 'denied' | 'cancelled';
  grant_id: string | null;
  approval: unknown;
  requested_log: RequestedWorkoutLog | null;
  created_at: Date;
  expires_at: Date;
};

// No grant exists until the signed-in owner approves. The browser never receives the token.
export async function startConnection(body: unknown, client = 'local') {
  await consumeRequestBudget(
    { namespace: 'agent-enrollment', windowSeconds: 600, clientLimit: 5, totalLimit: 30 },
    client,
  );
  const { label, requestedLog } = agentConnectionStartSchema
    .extend({ requestedLog: requestedWorkoutLogSchema.optional() })
    .parse(body);
  assert(
    !requestedLog,
    'upgrade_required',
    'Update the agent and use a normal Full coaching connection to log workouts or weights.',
    410,
  );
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
      if (isRoleGrant(stored.scope)) role = stored.scope.role;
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
    ...(row.requested_log ? { requestedLog: row.requested_log } : {}),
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
    const planning = planningScope(scope),
      history = historicalScope(scope);
    assert(
      planning?.workoutDates &&
        !planning.logOnly &&
        history &&
        history.categories.includes('training'),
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
    const updated = isRoleGrant(row.scope)
      ? {
          ...row.scope,
          decisionId: randomUUID(),
          planning: { ...row.scope.planning!, workoutDates: dates },
        }
      : undefined;
    if (updated) await recordDecision(tx, id, updated, 'workout-dates');
    const changed =
      await tx`update host.grants set scope=${updated ? tx`${tx.json(updated)}::jsonb` : tx`jsonb_set(scope,'{planning,workoutDates}',${tx.json(dates)})`} where id=${id} and not revoked and expires_at>clock_timestamp()`;
    assert(changed.count === 1, 'invalid_grant', 'This connection is no longer active.', 403);
    return { ok: true };
  });
}

export async function validateMatchGrant(scope: GrantScope, tx: Transaction, approvedOn?: string) {
  const h = historicalScope(scope),
    rights = h?.raceMatching;
  const planning = planningScope(scope);
  if (planning?.allowWorkoutSportCorrections)
    assert(
      !isPublicDemo() && !planning.logOnly && h?.categories.includes('training'),
      'invalid_scope',
      'Sport corrections require shared training history on a private planning connection.',
      400,
    );
  if (planning?.allowWorkoutActivityLinks) {
    assert(
      !isPublicDemo() &&
        !planning.logOnly &&
        planning.workoutDates &&
        h?.categories.includes('training') &&
        h.categories.includes('activities') &&
        (await readRuntimePluginEnabled('garmin', tx)) &&
        (await readRuntimePluginEnabled('activity-records', tx)),
      'invalid_scope',
      'Enable Garmin and share workout dates, training and recorded activities to propose links.',
      400,
    );
  }
  if (planning?.workoutDates) {
    const dates = planning.workoutDates;
    const today = todayInTimeZone((await loadProfile(tx))?.timezone);
    assert(
      !isPublicDemo() &&
        !planning.logOnly &&
        h?.categories.includes('training') &&
        planning.from === (approvedOn ?? today) &&
        h.to === (approvedOn ?? today) &&
        (!h.from || (dates.from && dates.from >= h.from)) &&
        (!planning.to || (dates.to && dates.to <= planning.to)),
      'invalid_scope',
      'Choose shared workout history and current planning dates on a private connection.',
      400,
    );
  }
  if (h?.conditions) {
    await assertConditionAccess(tx, scope);
    assert(
      h.to <= todayInTimeZone((await loadProfile(tx))?.timezone),
      'invalid_scope',
      'Choose historical effort dates.',
      400,
    );
  }
  if (h?.activityComparisons) {
    const today = todayInTimeZone((await loadProfile(tx))?.timezone);
    assert(
      !isPublicDemo() &&
        !planningScope(scope)?.logOnly &&
        h.to <= today &&
        (await readRuntimePluginEnabled('activity-records', tx)) &&
        (await readRuntimePluginEnabled('agent-bridge', tx)),
      'invalid_scope',
      'Choose past activity history on a private connection.',
      400,
    );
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
  if (planningScope(scope)?.objectives) await assertObjectiveAccess(tx, scope);
  if (h?.benchmarks) await assertBenchmarkAccess(tx, scope);
  if ('version' in scope && scope.raceProposalStatus) {
    const plan = planningScope(scope);
    assert(
      !isPublicDemo() &&
        isRaceAnalysisEnabled() &&
        !plan?.logOnly &&
        canShareRaceProposalStatus(h, plan),
      'invalid_scope',
      'Choose race proposal access in a private Race analysis connection first.',
      400,
    );
  }
  if (h?.raceHistory) {
    const read = h.raceHistory;
    const today = todayInTimeZone((await loadProfile(tx))?.timezone);
    assert(
      !isPublicDemo() &&
        isRaceAnalysisEnabled() &&
        !planningScope(scope)?.logOnly &&
        (!h.from || read.from >= h.from) &&
        read.to <= h.to &&
        read.to <= today &&
        (!read.managePastRaces || read.managePastRaces.to < today),
      'invalid_scope',
      'Choose dates within the shared past in a private Race analysis connection.',
      400,
    );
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
  if (!h || !rights) return;
  assert(
    h.categories.includes('activities') &&
      !planningScope(scope)?.logOnly &&
      !isPublicDemo() &&
      isRaceAnalysisEnabled(),
    'invalid_scope',
    'Enable Race analysis and choose activity history in a private connection outside workout logging.',
    400,
  );
  if (rights.raceIds === 'all') return;
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  for (const id of rights.raceIds) {
    const race = await findRaceEvent(id, tx);
    assert(
      race && race.date <= today && race.date <= h.to && (!h.from || race.date >= h.from),
      'invalid_race',
      'Select past races covered by activity history.',
      400,
    );
  }
}

export async function assertUpcomingRaces(raceIds: readonly string[], tx: Transaction) {
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const races = await Promise.all(raceIds.map((raceId) => findRaceEvent(raceId, tx)));
  assert(
    races.every((race) => race && race.date >= today),
    'invalid_race',
    'Choose races that take place today or later.',
    400,
  );
}

export async function assertInjuryPeriod(scope: ReturnType<typeof planningScope>, tx: Transaction) {
  const range = scope?.injuryManagement;
  if (!range) return;
  const timeZone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const today = todayInTimeZone(timeZone);
  assert(
    range.to <= today,
    'invalid_period',
    `Injury management must end on or before today (${today} in ${timeZone}).`,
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
  // Keep unknown tokens off the domain lock. A grant can outlive its pairing
  // and still authorize pending proposals after it expires.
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
