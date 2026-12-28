import {
  resolveProposalAccess,
  currentProposal,
  approvedRole,
  effectiveGrant,
} from './role-policy';
import {
  type EntityChange,
  type GrantScope,
  type ImportProjection,
} from '@athlete-panel/contracts';
import {
  connection,
  readSnapshot,
  readTransaction,
  type Transaction,
} from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { canonical, digest } from '../../packages/host/src/crypto';
import { isRaceAnalysisEnabled } from '../../instance/race-context';
import { demoGrantFilter } from './demo';
import { unexpired } from './revisions';

export async function grantForToken(
  token: string,
  tx: Transaction | ReturnType<typeof connection> = connection(),
) {
  const [grant] = await tx<
    { id: string; label: string; scope: unknown; expires_at: Date }[]
  >`select id,label,scope,expires_at from host.grants where token_hash=${digest(token)} and revoked=false and expires_at>clock_timestamp() ${demoGrantFilter(tx)}`;
  assert(grant, 'invalid_grant', 'This agent grant is expired or revoked.', 401);
  return { ...grant, scope: approvedRole(grant.scope) };
}
export async function scopedRaceRead<T>(
  token: string,
  read: (tx: Transaction, access: GrantScope, grantId: string, expiresAt: Date) => Promise<T>,
) {
  const result = await scopedGrantRead(token, (tx, access, id, expiresAt) => {
    assert(isRaceAnalysisEnabled(), 'forbidden', 'Race analysis is disabled.', 403);
    return read(tx, access, id, expiresAt);
  });
  assert(isRaceAnalysisEnabled(), 'invalid_grant', 'Race analysis is disabled.', 401);
  return result;
}
export async function assertCurrentGrant(
  tx: Transaction,
  token: string,
  grant: Awaited<ReturnType<typeof grantForToken>>,
  access: GrantScope,
) {
  const current = await grantForToken(token, tx);
  assert(
    current.id === grant.id &&
      canonical(current.scope) === canonical(grant.scope) &&
      canonical(await effectiveGrant(tx, current.scope)) === canonical(access),
    'invalid_grant',
    'This agent grant expired or changed.',
    401,
  );
}
export async function scopedGrantRead<T>(
  token: string,
  read: (tx: Transaction, access: GrantScope, grantId: string, expiresAt: Date) => Promise<T>,
  beforeDelivery?: (tx: Transaction, access: GrantScope) => Promise<unknown>,
) {
  // Check credentials and maintenance outside the data snapshot so a concurrent
  // revocation takes effect before delivery. Never hold two pooled connections.
  const liveGrant = () => readTransaction((tx) => grantForToken(token, tx));
  const grant = await liveGrant();
  const { result, access } = await readSnapshot(async (tx) => {
    const access = await effectiveGrant(tx, grant.scope);
    return { result: await read(tx, access, grant.id, grant.expires_at), access };
  });
  await readTransaction(async (tx) => {
    await assertCurrentGrant(tx, token, grant, access);
    if (beforeDelivery) await beforeDelivery(tx, access);
  });
  return result;
}

export async function activeRouteApproval(
  input: { id: string; digest: string },
  importOnly = false,
) {
  // The full proposal and its scope were revalidated under the domain lock.
  // Check the grant clock once more after releasing that lock, at dispatch.
  await readTransaction(async (tx) => {
    const [active] = await tx`select g.scope,p.context->'scope' as submitted
      from host.proposals p join host.grants g on g.id=p.grant_id
      where p.id=${input.id} and p.digest=${input.digest} and p.status='pending'
        and ${unexpired(tx, true, true)} and not g.revoked and g.expires_at>clock_timestamp()`;
    const resolved = active && (await resolveProposalAccess(tx, active.scope));
    // Import proposals store the effective grant, including any clipped race dates.
    assert(
      active &&
        resolved &&
        (await currentProposal(tx, input.id, resolved.accessDigest)) &&
        (!importOnly || canonical(active.submitted) === canonical(resolved.access)),
      'invalid_grant',
      'Route import approval expired or was withdrawn. Request a new proposal.',
      403,
    );
  });
}
export async function markApplied(
  tx: Transaction,
  output: {
    id: string;
    proposalId: string;
    changes?: EntityChange[];
    deletedFileIds?: string[];
    receipt?: ImportProjection;
  },
  requireLiveGrant: boolean,
) {
  // The grant is locked during evaluation, but its expiry can pass while applying.
  // Check at the final write so a refusal rolls back the result and audit together.
  const [applied] = await tx<
    { authorized: boolean }[]
  >`update host.proposals set status='applied',decided_at=statement_timestamp(),result=${tx.json(output as never)}
  where id=${output.proposalId} and status='pending' and ${unexpired(tx, true)}
  returning ${
    requireLiveGrant
      ? tx`exists(select 1 from host.grants g where g.id=host.proposals.grant_id and not g.revoked and g.expires_at > clock_timestamp())`
      : tx`true`
  } as authorized`;
  assert(
    applied,
    'proposal_expired',
    'This proposal expired after seven days. Request a replacement.',
    409,
  );
  assert(applied.authorized, 'invalid_grant', 'Agent access expired. Request a new proposal.', 403);
}
