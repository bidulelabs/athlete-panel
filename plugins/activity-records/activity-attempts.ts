import {
  resolvedActivityAttemptsSchema,
  type GrantScope,
  type ResolvedActivityAttempts,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { readActivityComparison } from './activity-comparison';

// Same-protocol comparison is a composition of two reads in one snapshot.
// The resolver, never the request body, establishes the common protocol and
// binds its source revisions. Recheck recording permissions independently.
export async function compareActivityAttempts<Reference>(
  tx: Transaction,
  agent: { access: GrantScope; grantId: string } | null,
  references: readonly Reference[],
  resolve: (
    tx: Transaction,
    access: GrantScope | null,
    refs: readonly Reference[],
  ) => Promise<ResolvedActivityAttempts>,
) {
  if (references.length < 2 || references.length > 6)
    throw new Error('Choose two to six attempts.');
  const { protocolRevision, query } = resolvedActivityAttemptsSchema.parse(
    await resolve(tx, agent?.access ?? null, references),
  );
  if (query.sources.length !== references.length)
    throw new Error('Resolve every selected recording in order.');
  const comparison = await readActivityComparison(tx, query, agent);
  return { protocolRevision, comparison };
}
