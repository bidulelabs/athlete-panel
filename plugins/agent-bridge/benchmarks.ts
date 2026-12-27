import {
  benchmarkQuerySchema,
  includesAgentDate,
  planningScope,
  workoutProposalDates,
  type BenchmarkCommand,
  type ActivityComparisonEvidence,
  type GrantScope,
  type BenchmarkQuery,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assertBenchmarkAccess } from './benchmark-access';

import { assert } from '../../packages/host/src/errors';
import { applyCommands, benchmarkState, readBenchmarks } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { checkActivityEvidence } from './activity-comparison';
import { scopedGrantRead } from './race-access';

async function page(tx: Transaction, access: GrantScope, grantId: string, q: BenchmarkQuery) {
  const history = await assertBenchmarkAccess(tx, access);
  const state = await benchmarkState(tx, q);
  const scope = { grantId, history, planning: planningScope(access) };
  const page = await readBenchmarks(tx, state, q, scope);
  return { state, scope, page };
}
export function benchmarksForToken(token: string, body: unknown) {
  return scopedGrantRead(
    token,
    async (tx, access, id) => (await page(tx, access, id, benchmarkQuerySchema.parse(body))).page,
    assertBenchmarkAccess,
  );
}

export async function checkBenchmark(
  tx: Transaction,
  access: GrantScope,
  grantId: string,
  c: BenchmarkCommand,
  contextDigest: string,
  evidence?: ActivityComparisonEvidence,
) {
  const h = await assertBenchmarkAccess(tx, access),
    g = h.benchmarks!,
    p = planningScope(access);
  const defining = c.action === 'benchmark.define' || c.action === 'benchmark.revise';
  assert(
    defining
      ? g.define
      : c.action === 'benchmark.schedule'
        ? g.schedule && p && !p.logOnly
        : g.link && g.results,
    'forbidden',
    'This benchmark operation was not approved.',
    403,
  );
  if (defining)
    assert(
      (c.action !== 'benchmark.define' || !g.sports || g.sports.includes(c.sport)) &&
        (c.protocol.metric === 'firstSet'
          ? h.includePerformedExercises
          : h.categories.includes('activities')),
      'forbidden',
      'Choose a shared sport and measurement.',
      403,
    );
  const q: BenchmarkQuery = c.action === 'benchmark.define' ? {} : { benchmarkId: c.id };
  if (c.action === 'benchmark.attach') {
    q.activityId = c.source.activityId;
    q.workoutId = c.source.workoutId;
  }
  const { state, scope, page: before } = await page(tx, access, grantId, q);
  assert(
    before.contextDigest === contextDigest,
    'stale_benchmark',
    'Benchmark evidence changed. Refresh the selection and submit a new proposal.',
    409,
  );
  const benchmark = state.benchmarks.find((b) => b.id === c.id);
  if (evidence) {
    const protocol = defining ? c.protocol : benchmark?.protocols.at(-1);
    const sport = c.action === 'benchmark.define' ? c.sport : benchmark?.sport;
    assert(
      (defining || c.action === 'benchmark.schedule') &&
        sport === evidence.query.sport &&
        ((protocol?.metric === 'averagePower' && evidence.query.metric === 'power') ||
          (protocol?.metric === 'climbTime' && evidence.query.metric === 'elapsed')) &&
        (!evidence.protocol ||
          c.action === 'benchmark.define' ||
          c.id === evidence.protocol.attempts[0]!.benchmarkId),
      'invalid_comparison_target',
      'Choose a matching recorded test or repeat of the same benchmark.',
      400,
    );
    await checkActivityEvidence(tx, access, grantId, evidence);
  }
  if (c.action === 'benchmark.revise') {
    assert(
      !benchmark?.links.length ||
        (before.results?.attempts.length === benchmark.links.length && g.results),
      'forbidden',
      'This change would affect attempts outside shared history.',
      403,
    );
  }
  if (c.action === 'benchmark.attach') {
    assert(
      before.source &&
        c.sourceRevision === before.source.revision &&
        (!c.source.lap || before.source.efforts.some((e) => e.lap === c.source.lap)) &&
        (!before.source.activityId ||
          c.source.activityId === before.source.activityId ||
          c.source.exerciseId),
      'stale_benchmark',
      'Refresh the recording and select the exact source.',
      409,
    );
  }
  if (c.action === 'benchmark.detach')
    assert(
      before.results?.attempts.some((a) => a.ref.attemptId === c.attemptId),
      'forbidden',
      'Select a shared attempt.',
      403,
    );
  if (c.action === 'benchmark.schedule') {
    const today = todayInTimeZone(state.profile?.timezone);
    assert(
      p &&
        c.tests.every(
          ({ date }) =>
            date >= today &&
            includesAgentDate(p, date) &&
            includesAgentDate(workoutProposalDates(p), date),
        ),
      'out_of_scope',
      'Choose repeat dates within the approved workout dates and planning period.',
      403,
    );
  }
  // The benchmark union cannot carry arbitrary workout/profile edits. The
  // schedule handler creates only new, independent tests using this protocol.
  const result = applyCommands(state, [c], { actor: 'owner' });
  assert(
    result.changes.every(
      (x) =>
        (x.entity === 'benchmark' && x.id === c.id) ||
        (c.action === 'benchmark.schedule' &&
          x.entity === 'workout' &&
          !x.before &&
          c.tests.some((t) => t.workoutId === x.id)),
    ),
    'out_of_scope',
    'Unexpected changes outside the selected benchmark.',
    403,
  );
  const after = await readBenchmarks(tx, result.state, { benchmarkId: c.id }, scope);
  return { ...result, benchmarkPreview: { before: before.results, after: after.results } };
}
