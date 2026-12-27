import type { BenchmarkAttemptRef, GrantScope } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assertAttemptAccess } from '../activity-records/public/server';
import { resolveBenchmarkAttempts } from '../training/public/server';
import { assertBenchmarkAccess } from './benchmark-access';

// For compareActivityAttempts in the same authenticated snapshot. Activity
// Records owns the independent comparison grant and opaque recording revisions.
export function benchmarkAttemptResolver(
  recordingRevision: (tx: Transaction, access: GrantScope | null, id: string) => Promise<string>,
) {
  return async (
    tx: Transaction,
    access: GrantScope | null,
    refs: readonly BenchmarkAttemptRef[],
  ) => {
    const scope = access ? { history: await assertBenchmarkAccess(tx, access) } : undefined;
    const { protocolRevision, measurements, query } = await resolveBenchmarkAttempts(
      tx,
      scope,
      refs,
      access ? (power) => assertAttemptAccess(tx, access, refs, power) : undefined,
    );
    const sources = [];
    for (const source of query.sources)
      sources.push({ ...source, revision: await recordingRevision(tx, access, source.id) });
    return { protocolRevision, measurements, query: { ...query, sources } };
  };
}
