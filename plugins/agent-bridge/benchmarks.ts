import {
  benchmarkQuerySchema,
  historicalScope,
  planningScope,
  type BenchmarkCommand,
  type GrantScope,
  type BenchmarkQuery,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { assert } from '../../packages/host/src/errors';
import { applyCommands, benchmarkState, readBenchmarks } from '../training/public/server';
import { todayInTimeZone } from '../training/public/shared';
import { scopedGrantRead } from './race-access';

export async function assertBenchmarkAccess(tx: Transaction, access: GrantScope) {
  const h = historicalScope(access),
    p = planningScope(access);
  assert(
    !isPublicDemo() &&
      h?.benchmarks &&
      h.categories.includes('training') &&
      !p?.logOnly &&
      (!h.benchmarks.schedule || p) &&
      (await readRuntimePluginEnabled('agent-bridge', tx)) &&
      (await readRuntimePluginEnabled('training', tx)) &&
      (await readRuntimePluginEnabled('activity-records', tx)),
    'forbidden',
    'Share benchmarks and training history on a private connection. Scheduling requires planning access.',
    403,
  );
  return h;
}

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
      p && c.tests.every((t) => t.date >= today && t.date >= p.from && (!p.to || t.date <= p.to)),
      'out_of_scope',
      'Choose repeat dates inside the planning period.',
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
