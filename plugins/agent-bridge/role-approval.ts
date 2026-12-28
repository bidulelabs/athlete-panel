import { randomUUID } from 'node:crypto';
import {
  roleScopeSchema,
  roleConfirmationSchema,
  pairingRoleSchema,
  rolePreviewSchema,
  type RoleReviewInput,
  type GrantScope,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, readTransaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import type { OperationContext } from '../../packages/plugin-sdk/src';
import { loadProfile } from '../../instance/services';
import { todayInTimeZone } from '../training/public/shared';
import { validateSelection } from './proposal-files';
import { approvedGrant, recordDecision } from './role-policy';

import { publicStatus, validateRoleResources, type ConnectionRow } from './connections';

async function resolve(tx: Transaction, choice: RoleReviewInput, today: string) {
  const {
    id,
    terms,
    role,
    weekStartsOn,
    workoutDates,
    recordings,
    files,
    races,
    pastRaces,
    injuries,
  } = choice;
  const demo = isPublicDemo();
  assert(
    !demo || !(workoutDates || recordings || files || races || pastRaces || injuries),
    'forbidden',
    'Private selections are unavailable in the demo.',
    403,
  );
  const saved = roleScopeSchema.parse({
    version: 4,
    decisionId: id,
    approvedOn: today,
    demo,
    terms,
    role,
    weekStartsOn,
    ...(!demo &&
      role === 'Full coaching' && {
        workoutDates: workoutDates ?? { from: null, to: null },
        recordings: recordings ?? 'all',
        files: files ?? 'all',
        ...(races && { races }),
        ...(injuries && { injuries }),
        pastRaces: pastRaces ?? { from: today.slice(0, 4) + '-01-01', to: today, raceIds: 'all' },
      }),
  });
  const access = await approvedGrant(tx, saved);
  await validateRoleResources(access, tx, today);
  await validateSelection(tx, access.planning);
  return { saved, access };
}
function preview(choice: RoleReviewInput, access: GrantScope, expiresAt: string, binding: unknown) {
  const review = digest(canonical({ choice, access, expiresAt, binding }));
  return rolePreviewSchema.parse({ role: choice.role, access, expiresAt, review });
}
function confirm(review: string, expected: string) {
  assert(
    review === expected,
    'stale_grant',
    'Access changed. Review the current role, limits and expiry again.',
    409,
  );
}

async function pairing(
  tx: Transaction,
  choice: RoleReviewInput,
  context?: OperationContext,
  confirmation?: { code: string; review: string },
) {
  const demo = isPublicDemo(),
    session = demo ? context?.demoSessionHash : undefined;
  assert(!demo || session, 'unauthorized', 'Sign in to the demo first.', 401);
  const [row] = await tx<
    ConnectionRow[]
  >`select * from agent_bridge.connections where id=${choice.id} ${confirmation ? tx`for update` : tx``}`;
  assert(
    row && row.expires_at.getTime() > Date.now(),
    'connection_expired',
    'Request expired. Connect again.',
    410,
  );
  assert(
    row.status === 'pending',
    'connection_unavailable',
    'This request is no longer pending.',
    409,
  );
  if (confirmation)
    assert(
      confirmation.code === row.code,
      'code_mismatch',
      'The connection code does not match.',
      409,
    );
  const reviewed = Date.parse(choice.reviewedAt);
  assert(
    reviewed >= row.created_at.getTime() && reviewed <= Date.now(),
    'stale_grant',
    'Refresh the connection request.',
    409,
  );
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  const { saved, access } = await resolve(tx, choice, today);
  const hours = demo ? 1 : choice.expiresInHours;
  const expiresAt = new Date(reviewed + hours * 3600000).toISOString();
  const result = preview(choice, access, expiresAt, {
    saved,
    code: row.code,
    credential: row.token_hash,
    session,
  });
  if (confirmation) confirm(confirmation.review, result.review);
  return { result, row, saved, session, hours };
}

export async function previewRole(body: unknown, context?: OperationContext) {
  const choice = pairingRoleSchema.parse(body);
  return readTransaction(async (tx) => (await pairing(tx, choice, context)).result);
}
export async function approveConnection(body: unknown, context?: OperationContext) {
  const { choice, code, review } = roleConfirmationSchema.parse(body);
  return transaction(async (tx) => {
    const { result, row, saved, session, hours } = await pairing(tx, choice, context, {
      code,
      review,
    });
    const approval = {
      id: choice.id,
      code,
      label: choice.label,
      expiresInHours: hours,
      choice,
      review,
      ...(session && { demoSessionHash: session }),
    };
    const id = randomUUID();
    await tx`insert into host.grants(id,token_hash,label,scope,expires_at) values(${id},${row.token_hash},${choice.label},${tx.json(saved)},${result.expiresAt})`;
    await recordDecision(tx, id, saved, 'pairing', result.access);
    const changed =
      await tx`update agent_bridge.connections set status='approved',grant_id=${id},approval=${tx.json(approval)} where id=${row.id} and expires_at>clock_timestamp() and status='pending'`;
    assert(changed.count === 1, 'connection_expired', 'Request expired. Connect again.', 410);
    return {
      ...(await publicStatus({ ...row, status: 'approved', grant_id: id }, tx)),
      role: choice.role,
    };
  });
}
