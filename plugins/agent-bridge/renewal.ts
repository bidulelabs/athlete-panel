import type { ISql } from 'postgres';
import { AGENT_GRANT_EXPIRY_HOURS, renewConnectionSchema } from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';

export type RenewalRow = {
  id: string;
  scope: unknown;
  label: string;
  expiresAt: Date;
  revoked: boolean;
  pairing: string | null;
  tokenHash: string;
  hours: unknown;
};

// Only an approved pairing for this exact credential supplies a renewal term.
// A matching label, pasted token or pairing code alone never suffices.
export const verifiedPairing = (sql: ISql) => sql`left join agent_bridge.connections c
  on c.token_hash=g.token_hash and c.grant_id=g.id and c.status='approved'
  and c.approval->>'id'=c.id::text and c.approval->>'code'=c.code
  and not (c.approval ? 'demoSessionHash')`;
export const renewalFields = (sql: ISql) => sql`g.id, g.label, g.scope, g.revoked,
  g.expires_at as "expiresAt", g.token_hash as "tokenHash", c.id as pairing,
  c.approval->'expiresInHours' as hours`;

export async function lockConnection(tx: Transaction, id: string) {
  const [row] = await tx<RenewalRow[]>`select ${renewalFields(tx)}
    from host.grants g ${verifiedPairing(tx)}
    where g.id=${id} and not g.revoked and g.expires_at>clock_timestamp() for update of g`;
  assert(
    row?.pairing,
    'invalid_grant',
    'This connection is no longer available. Connect again.',
    403,
  );
  return row;
}

export function renewalOffer(row: RenewalRow) {
  const { id, label, scope, pairing, tokenHash, hours } = row;
  const expiry = row.expiresAt.getTime();
  const remaining = expiry - Date.now();
  // At most one extra term in advance. A retry or stale tab cannot stack extensions.
  if (
    isPublicDemo() ||
    row.revoked ||
    (typeof scope === 'object' &&
      scope !== null &&
      'planning' in scope &&
      !!(scope.planning as { logOnly?: unknown } | null)?.logOnly) ||
    !pairing ||
    remaining <= 0 ||
    typeof hours !== 'number' ||
    hours <= 0 ||
    hours > AGENT_GRANT_EXPIRY_HOURS.month
  )
    return;
  if (remaining > hours * 3600000) return null;
  return {
    hours,
    expiresAt: new Date(expiry + hours * 3600000).toISOString(),
    review: digest(canonical({ id, label, scope, pairing, tokenHash, hours, expiry })),
  };
}

export async function renewConnection(body: unknown) {
  const { id, review } = renewConnectionSchema.parse(body);
  assert(!isPublicDemo(), 'forbidden', 'Demo connections cannot be renewed.', 403);
  return transaction(async (tx) => {
    const row = await lockConnection(tx, id);
    const offer = renewalOffer(row);
    assert(
      offer?.review === review,
      'stale_grant',
      'The connection changed. Refresh Connected agents to check the current access and expiry.',
      409,
    );
    // Never reconstruct the grant from a preset, even for an old scope.
    const changed = await tx`update host.grants set expires_at=${offer.expiresAt}
      where id=${id} and not revoked and expires_at>clock_timestamp()`;
    assert(changed.count === 1, 'invalid_grant', 'This connection is no longer active.', 403);
    return { ok: true };
  });
}
