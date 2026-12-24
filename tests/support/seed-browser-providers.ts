import { closeDatabase } from '../../packages/host/src/db';
import { seedProviders } from './providers';

// Existing connection and calendar suites exercise an upgraded owner with both integrations.
try {
  await seedProviders('garmin', 'apple-health');
} finally {
  await closeDatabase();
}
