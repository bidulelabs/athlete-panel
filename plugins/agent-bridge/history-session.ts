import { isRoleGrant } from './role-policy';
import { z } from 'zod';
import { canonical, decrypt, encrypt, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import type { Transaction } from '../../packages/host/src/db';
import { historicalAvailability, historyVersions } from '../../instance/history-services';
import {
  historicalScope,
  planningScope,
  type GrantScope,
  type HistoryQuery,
  type HistoryScope,
  type HistoryResponse,
} from '@athlete-panel/contracts';
import { grantForToken } from './service';
import { effectiveGrant } from './workout-dates';
import { historicalCategories } from './history-policy';
import {
  FIRST_HISTORY_DATE,
  resolveHistoryQuery,
  type ResolvedHistoryQuery,
} from './history-query';
const reviewSchema = z
  .object({
    purpose: z.literal('history-review-v1'),
    grantId: z.string(),
    scopeHash: z.string(),
    versions: z.record(z.string(), z.string()),
    asOf: z.string(),
    expiresAt: z.string(),
  })
  .strict();
const cursorSchema = z
  .object({
    purpose: z.literal('history-page-v1'),
    reviewHash: z.string(),
    queryHash: z.string(),
    after: z.object({ date: z.string(), id: z.string() }).optional(),
    key: z.string().optional(),
    summaryFrom: z.string().optional(),
  })
  .strict();
function decode<T>(value: string, schema: z.ZodType<T>): T {
  try {
    return schema.parse(JSON.parse(decrypt(value)));
  } catch {
    throw new Error('Invalid historical cursor or review token. Restart with history discover.');
  }
}

// Discovery and open-ended summaries must use the same visible sources, including coverage.
export async function permittedAvailability(
  tx: Transaction,
  q: ResolvedHistoryQuery,
  scope: HistoryScope,
) {
  const categories = q.category ? [q.category] : historicalCategories(scope);
  if (!q.category && scope.categories.some((c) => c === 'activities' || c === 'health'))
    categories.push('coverage');
  const rows = [];
  for (const category of categories) {
    rows.push(await historicalAvailability(tx, { category, from: q.from, to: q.to }, scope));
  }
  return rows;
}

// Keep old reviews on their original protocol. A dated review also binds the
// approval (including future bounds) and the local identifier projection.
function historyAccess(access: GrantScope, saved: unknown) {
  const history = historicalScope(access);
  const dated = !!planningScope(access)?.workoutDates;
  const scopeHash = digest(
    canonical(
      isRoleGrant(saved)
        ? { saved, access }
        : dated
          ? { saved, history, identifiers: 'panel-v1' }
          : history,
    ),
  );
  return { scopeHash, dated };
}
export async function openHistorySession(
  tx: Transaction,
  token: string,
  candidateId: string,
  operation: HistoryResponse['operation'],
  input: HistoryQuery,
) {
  const grant = await grantForToken(token, tx);
  assert(grant.id === candidateId, 'invalid_grant', 'This connection is unavailable.', 401);
  const access = await effectiveGrant(tx, grant.scope);
  const scope = historicalScope(access);
  assert(
    scope,
    'forbidden',
    'This connection has no historical access. Approve historical review in your browser.',
    403,
  );
  const q = resolveHistoryQuery(input, scope, operation);
  const versions = await historyVersions(tx, scope),
    { scopeHash, dated } = historyAccess(access, grant.scope);
  let review: z.infer<typeof reviewSchema>;
  try {
    review = input.reviewToken
      ? decode(input.reviewToken, reviewSchema)
      : {
          purpose: 'history-review-v1',
          grantId: grant.id,
          scopeHash,
          versions,
          asOf: new Date().toISOString(),
          expiresAt: grant.expires_at.toISOString(),
        };
  } catch {
    assert(false, 'invalid_cursor', 'Invalid review token. Restart with history discover.', 400);
  }
  assert(
    review.grantId === grant.id,
    'invalid_cursor',
    'This review belongs to different approved access.',
    403,
  );
  assert(
    review.scopeHash === scopeHash && canonical(review.versions) === canonical(versions),
    'history_changed',
    'History changed. Discard this review and its pages, then restart with history discover.',
    409,
  );
  const reviewToken = input.reviewToken ?? encrypt(canonical(review));
  const openStart = scope.from === null && input.from === undefined;
  if (scope.from === null && operation === 'summary') {
    // Look before the requested start so a gap within recorded history stays visible.
    const rows = await permittedAvailability(tx, { ...q, from: FIRST_HISTORY_DATE }, scope);
    const first = rows.reduce((date, { from }) => (from && from < date ? from : date), q.to);
    if (q.from < first) q.from = first;
  }
  const query = {
    ...q,
    from: openStart && operation !== 'summary' ? undefined : q.from,
    reviewToken: undefined,
    cursor: undefined,
  };
  const queryHash = digest(canonical({ operation, ...query }));
  let cursor: z.infer<typeof cursorSchema> | undefined;
  if (input.cursor) {
    try {
      cursor = decode(input.cursor, cursorSchema);
    } catch {
      assert(false, 'invalid_cursor', 'Invalid cursor. Restart with history discover.', 400);
    }
    assert(
      input.reviewToken &&
        cursor.reviewHash === digest(reviewToken) &&
        cursor.queryHash === queryHash,
      'invalid_cursor',
      'Cursor does not match this review, operation, filters or page size.',
      400,
    );
  }
  return {
    scope,
    q,
    versions,
    review,
    reviewToken,
    query,
    queryHash,
    cursor,
    grantId: String(grant.id),
    dated,
    scopeHash,
  };
}
export type HistorySession = Awaited<ReturnType<typeof openHistorySession>>;
export async function validateHistorySession(
  tx: Transaction,
  token: string,
  session: HistorySession,
) {
  assert(
    canonical(await historyVersions(tx, session.scope)) === canonical(session.versions),
    'history_changed',
    'History changed during this request. Discard the review and restart with history discover.',
    409,
  );
  const current = await grantForToken(token, tx);
  const access = await effectiveGrant(tx, current.scope);
  assert(
    current.id === session.grantId &&
      historyAccess(access, current.scope).scopeHash === session.scopeHash,
    'invalid_grant',
    'History access changed. Restart with history discover.',
    401,
  );
}
export function historyCursor(
  session: HistorySession,
  position: { after: { date: string; id: string } } | { summaryFrom: string; key?: string },
) {
  return encrypt(
    canonical({
      purpose: 'history-page-v1',
      reviewHash: digest(session.reviewToken),
      queryHash: session.queryHash,
      ...position,
    }),
  );
}
export function historySummaryCacheKey(session: HistorySession) {
  return digest(
    canonical({
      grantId: session.grantId,
      scopeHash: session.scopeHash,
      versions: session.versions,
      queryHash: session.queryHash,
      summaryFrom: session.cursor?.summaryFrom ?? session.q.from,
    }),
  );
}
