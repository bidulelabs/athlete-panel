import { connection } from '../../packages/host/src/db';
import { pairSyntheticAgent } from '../../scripts/lib/synthetic-agent';
import { isolatedDatabaseUrl } from './test-database';

export async function pairAgent(...args: Parameters<typeof pairSyntheticAgent>) {
  isolatedDatabaseUrl('TEST_DATABASE_URL');
  isolatedDatabaseUrl('DATABASE_URL');
  await connection()`delete from host.request_budgets where namespace='agent-enrollment'`;
  return pairSyntheticAgent(...args);
}
