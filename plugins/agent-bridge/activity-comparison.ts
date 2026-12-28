import {
  planningScope,
  activityComparisonRequestSchema,
  activityEvidenceRequest,
  type GrantScope,
  type ActivityComparisonEvidence,
  type AgentCommand,
  type Command,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import {
  assertConditionAccess,
  activityComparisonOptions,
  compareActivityAttempts,
  activityComparisonRevision,
  readActivitySamples,
  readActivityComparison,
} from '../activity-records/public/server';
import { effectiveDate, todayInTimeZone } from '../training/public/shared';
import { assertBenchmarkAccess } from './benchmark-access';
import { benchmarkAttemptResolver } from './benchmark-attempts';
import { scopedGrantRead } from './race-access';

export function activitySamplesForToken(token: string, body: unknown) {
  return scopedGrantRead(token, (tx, access, id) => readActivitySamples(tx, access, id, body));
}
export function activityOptionsForToken(token: string, body: unknown) {
  return scopedGrantRead(token, (tx, access, grantId) =>
    activityComparisonOptions(tx, body, { grantId, access }),
  );
}
export async function compare(tx: Transaction, access: GrantScope, grantId: string, body: unknown) {
  const request = activityComparisonRequestSchema.parse(body);
  const agent = { access, grantId };
  if (!('attempts' in request)) return readActivityComparison(tx, request, agent);
  const result = await compareActivityAttempts(
    tx,
    agent,
    request.attempts,
    benchmarkAttemptResolver(activityComparisonRevision),
    request.stamp,
  );
  return result.comparison;
}
export function activityComparisonForToken(token: string, body: unknown) {
  return scopedGrantRead(
    token,
    (tx, access, grantId) => compare(tx, access, grantId, body),
    body && typeof body === 'object' && 'attempts' in body
      ? assertBenchmarkAccess
      : body && typeof body === 'object' && 'conditions' in body
        ? assertConditionAccess
        : undefined,
  );
}
export async function checkActivitySource(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  evidence: ActivityComparisonEvidence,
  before: WorkspaceState,
  commands: readonly (AgentCommand | Command)[],
) {
  const p = planningScope(access),
    c = commands[0];
  assert(
    commands.length === 1 && (c?.action === 'workout.update' || c?.action === 'workout.create'),
    'invalid_comparison_target',
    'Choose one future workout prescription.',
    400,
  );
  const workout =
    c.action === 'workout.update' ? before.workouts.find((w) => w.id === c.id) : c.values;
  const date = workout && effectiveDate(workout, before.plans);
  assert(
    p &&
      !p.logOnly &&
      workout &&
      workout.sport === evidence.query.sport &&
      !('completion' in workout && workout.completion) &&
      date &&
      date > todayInTimeZone(before.profile?.timezone) &&
      date >= p.from &&
      (!p.to || date <= p.to) &&
      (c.action === 'workout.create' ||
        Object.keys(c.values).every((k) =>
          ['steps', 'durationSeconds', 'distanceMeters', 'plannedElevationGainMeters'].includes(k),
        )),
    'forbidden',
    'Use a future workout of the same sport within the planning grant. Change only the prescription.',
    403,
  );
  await checkActivityEvidence(tx, access, grantId, evidence);
}
export async function checkActivityEvidence(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  evidence: ActivityComparisonEvidence,
) {
  const fresh = await compare(tx, access, grantId, activityEvidenceRequest(evidence));
  assert(
    canonical(fresh.evidence) === canonical(evidence) &&
      (!fresh.evidence.conditions || fresh.evidence.conditions.groups.every((g) => g.count > 0)) &&
      // Another valid pair cannot rehabilitate a conflicting cited source.
      !fresh.intervals.some(
        (interval, i) =>
          interval.distanceExclusion && fresh.evidence.observations[i]?.value === null,
      ) &&
      fresh.result.pairs.some((pair) =>
        pair.rows.some((row) => row.metric === evidence.query.metric && row.delta !== null),
      ),
    'stale_context',
    'Refresh comparison evidence and request a new proposal.',
    409,
  );
  const [live] =
    await tx`select 1 from host.grants where id=${grantId} and not revoked and expires_at>clock_timestamp()`;
  assert(live, 'invalid_grant', 'Comparison access expired. Request a new review.', 403);
}
