import {
  activityAttemptQuerySchema,
  activityComparisonRequestSchema,
  resolvedActivityAttemptsSchema,
  type BenchmarkAttemptRef,
  type GrantScope,
  type ResolvedActivityAttempts,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { resolveBenchmarkAttempts } from '../training/public/server';
import { activityComparisonRevision, readActivityComparison } from './activity-comparison';

// Only the server resolver can turn immutable references into measurements.
// The stamp on a saved owner link also pins the independent recording revisions.
export async function compareActivityAttempts(
  tx: Transaction,
  agent: { access: GrantScope; grantId: string } | null,
  references: readonly BenchmarkAttemptRef[],
  resolve: (
    tx: Transaction,
    access: GrantScope | null,
    refs: readonly BenchmarkAttemptRef[],
  ) => Promise<ResolvedActivityAttempts>,
  expectedStamp?: string,
) {
  const { attempts } = activityAttemptQuerySchema.parse({ attempts: references });
  const { protocolRevision, measurements, query } = resolvedActivityAttemptsSchema.parse(
    await resolve(tx, agent?.access ?? null, attempts),
  );
  const stamp = digest(canonical({ attempts, protocolRevision, query, measurements }));
  assert(
    (!expectedStamp || stamp === expectedStamp) &&
      measurements.length === attempts.length &&
      query.sources.length === attempts.length &&
      query.sources.every((s, i) => s.id === attempts[i]!.activityId),
    'stale_benchmark',
    'Refresh the selected recordings and benchmark attempts.',
    409,
  );
  const comparison = await readActivityComparison(tx, query, agent, {
    protocolRevision,
    attempts,
    stamp,
    measurements,
  });
  return { protocolRevision, comparison };
}

export async function ownerActivityComparison(tx: Transaction, body: unknown) {
  const request = activityComparisonRequestSchema.parse(body);
  if (!('attempts' in request)) return readActivityComparison(tx, request, null);
  // Owners can use benchmarks even with Agent Workspace disabled.
  const result = await compareActivityAttempts(
    tx,
    null,
    request.attempts,
    async (snapshot, _, refs) => {
      const resolved = await resolveBenchmarkAttempts(snapshot, undefined, refs);
      const sources = [];
      for (const source of resolved.query.sources)
        sources.push({
          ...source,
          revision: await activityComparisonRevision(snapshot, null, source.id),
        });
      return { ...resolved, query: { ...resolved.query, sources } };
    },
    request.stamp,
  );
  return result.comparison;
}
