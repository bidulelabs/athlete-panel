import { AppError } from '../packages/host/src/errors';
import { isPublicDemo } from '../packages/host/src/public-demo';
import type { RequestBudget } from '../packages/host/src/request-budget';

export const restrictedDemoOperations: ReadonlySet<string> = new Set([
  'host/plugins',
  'athlete/onboarding',
  'athlete/choose-activity-source',
  'garmin/configure',
  'garmin/set-key-expiry',
  'garmin/sync',
  'garmin/pause',
  'garmin/disconnect',
  'apple-health/issue-token',
  'apple-health/disconnect',
  'apple-health/set-source',
  'agent-bridge/grant',
  'agent-bridge/revoke',
  'agent-bridge/reject',
  'agent-bridge/apply',
  'agent-bridge/approve-connection',
  'agent-bridge/deny-connection',
]);

export const demoReadOnlyOperations: ReadonlySet<string> = new Set([
  'charts/summary',
  'agent-bridge/review',
  'training/history-details',
  'garmin/coverage',
  'agent-bridge/connection',
]);

export const PUBLIC_DEMO_MUTATION_BUDGET: RequestBudget = {
  namespace: 'public-demo-mutation',
  windowSeconds: 600,
  clientLimit: 60,
  totalLimit: 400,
};

export function isDemoMutatingOperation(
  plugin: string,
  operation: string,
  contract?: { readOnly?: boolean },
): boolean {
  if (contract?.readOnly) return false;
  return !demoReadOnlyOperations.has(`${plugin}/${operation}`);
}

export function requireDemoOperationAllowed(plugin: string, operation: string) {
  if (isPublicDemo() && restrictedDemoOperations.has(`${plugin}/${operation}`)) {
    throw new AppError(
      'public_demo_restricted',
      'This action is unavailable in the public demo.',
      403,
    );
  }
}

export function requireDemoUploadAllowed(plugin: string, operation: string) {
  if (isPublicDemo() && plugin === 'race-analysis' && operation === 'track') {
    throw new AppError(
      'public_demo_restricted',
      'GPS file uploads are disabled because everyone shares this public demo.',
      403,
    );
  }
}
