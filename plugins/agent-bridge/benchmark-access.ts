import { historicalScope, planningScope, type GrantScope } from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { assert } from '../../packages/host/src/errors';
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
