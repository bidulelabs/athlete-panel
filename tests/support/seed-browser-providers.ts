import { appendFileSync } from 'node:fs';
import { closeDatabase } from '../../packages/host/src/db';
import { seedProviders } from './providers';

// Existing connection and calendar suites exercise an upgraded owner with both integrations.
try {
  await seedProviders('garmin', 'apple-health');
} catch (error) {
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(process.env.GITHUB_OUTPUT, 'provider_failure=true\n');
  throw error;
} finally {
  await closeDatabase();
}
