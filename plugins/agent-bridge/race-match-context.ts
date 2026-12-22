import type { MatchRow } from '../../packages/contracts/src';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';

// The owner reviews skipped races too, so the entire ordered batch must still match.
export const matchContextDigest = (grantId: string, rows: readonly MatchRow[]) =>
  digest(canonical({ grantId, matches: rows.map((r) => r.matchDigest) }));

export function assertMatchContext(grantId: string, rows: readonly MatchRow[], expected: string) {
  assert(
    matchContextDigest(grantId, rows) === expected,
    'stale_context',
    'The race batch changed. Refresh race-matches and submit a new proposal.',
    409,
  );
}
