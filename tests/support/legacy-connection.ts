// Recreate pre-role pairings for compatibility tests. There is no live enrollment
// route for these snapshots.
import { randomUUID } from 'node:crypto';
import {
  agentConnectionApprovalSchema,
  planningScope,
  scopeFromGrant,
} from '@athlete-panel/contracts';
import { transaction } from '../../packages/host/src/db';
import { canonical } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import {
  publicStatus,
  validateMatchGrant,
  assertInjuryPeriod,
  assertUpcomingRaces,
  type ConnectionRow,
} from '../../plugins/agent-bridge/connections';
import { validateSelection } from '../../plugins/agent-bridge/proposal-files';

export async function approveConnection(body: unknown, context?: OperationContext) {
  const input = agentConnectionApprovalSchema.parse(body);
  const demo = isPublicDemo();
  const demoSessionHash = context?.demoSessionHash;
  assert(!demo || demoSessionHash, 'unauthorized', 'Sign in to the demo to approve access.', 401);
  const approval = demo
    ? { ...input, expiresInHours: Math.min(input.expiresInHours, 1), demoSessionHash }
    : input;
  return transaction(async (tx) => {
    const [row] = await tx<
      ConnectionRow[]
    >`select * from agent_bridge.connections where id=${input.id} for update`;
    assert(
      row && row.expires_at.getTime() > Date.now(),
      'connection_expired',
      'This request expired. Start again from Connect an agent.',
      410,
    );
    assert(row.code === input.code, 'code_mismatch', 'The connection code does not match.', 409);
    if (row.status === 'approved') {
      assert(
        canonical(row.approval) === canonical(approval),
        'connection_conflict',
        'This connection was already approved with different access.',
        409,
      );
      return publicStatus(row, tx);
    }
    assert(
      row.status === 'pending',
      'connection_unavailable',
      'This connection request is no longer pending.',
      409,
    );
    const scope = scopeFromGrant(input),
      id = randomUUID();
    assert(
      !row.requested_log ||
        (!planningScope(scope)?.workoutDates &&
          !planningScope(scope)?.allowWorkoutSportCorrections),
      'invalid_scope',
      'Start a general connection to share workout dates or propose sport corrections.',
      400,
    );
    await validateMatchGrant(scope, tx);
    await assertInjuryPeriod(planningScope(scope), tx);
    await validateSelection(tx, planningScope(scope));
    const raceIds = planningScope(scope)?.raceIds;
    if (raceIds) await assertUpcomingRaces(raceIds, tx);
    // Anchor the exact expiry displayed in Connect to the server's review time.
    // Older clients and demo sessions still start their duration at approval.
    const now = Date.now();
    const reviewed =
      !demo && 'reviewedAt' in input && input.reviewedAt ? Date.parse(input.reviewedAt) : now;
    assert(
      reviewed >= row.created_at.getTime() && reviewed <= now,
      'invalid_scope',
      'Refresh the request to check the access expiry.',
      400,
    );
    const expiresAt = new Date(reviewed + approval.expiresInHours * 3600000).toISOString();
    assert(Date.parse(expiresAt) > now, 'connection_expired', 'Access has expired.', 410);
    await tx`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${row.token_hash},${input.label},${tx.json(scope)},${expiresAt})`;
    await tx`update agent_bridge.connections set status='approved',grant_id=${id},approval=${tx.json(approval)} where id=${row.id}`;
    return publicStatus({ ...row, status: 'approved', grant_id: id }, tx);
  });
}
