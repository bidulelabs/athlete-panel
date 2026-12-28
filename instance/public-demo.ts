import { AppError } from '../packages/host/src/errors';
import { digest } from '../packages/host/src/crypto';
import { isPublicDemo } from '../packages/host/src/public-demo';
import type { RequestBudget } from '../packages/host/src/request-budget';

export const restrictedDemoOperations: ReadonlySet<string> = new Set([
  'host/plugins',
  'activity-records/save-ride',
  'activity-records/resolve-ride',
  'training/file-library',
  'training/file-uses',
  'training/workout-files',
  'training/manage-file',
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
  'coros/configure',
  'coros/sync',
  'coros/pause',
  'coros/disconnect',
  'coros/sleep-authorize',
  'coros/sleep-disconnect',
  'coros/push-workouts',
  'coros/workout-settings',
  'coros/apply-profile',
  'igpsport/connect',
  'igpsport/sync',
  'igpsport/pause',
  'igpsport/disconnect',
  'agent-bridge/grant',
  'agent-bridge/renew',
  'agent-bridge/switch-role',
  'agent-bridge/workout-dates',
  'agent-bridge/decision-visibility',
]);

// Called only after authenticating the session. Never pass the cookie to a plugin.
export function demoSessionHash(token?: string) {
  return isPublicDemo() && token ? digest(token) : undefined;
}

export const PUBLIC_DEMO_MUTATION_BUDGET: RequestBudget = {
  namespace: 'public-demo-mutation',
  windowSeconds: 600,
  clientLimit: 60,
  totalLimit: 400,
};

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
  if (isPublicDemo() && plugin === 'coros' && operation === 'fit') {
    throw new AppError(
      'public_demo_restricted',
      'FIT imports are disabled because everyone shares this public demo.',
      403,
    );
  }
  if (isPublicDemo() && plugin === 'training')
    throw new AppError(
      'public_demo_restricted',
      'File uploads are disabled in the shared demo.',
      403,
    );
  if (
    isPublicDemo() &&
    ((plugin === 'race-analysis' && operation === 'track') || plugin === 'igpsport')
  ) {
    throw new AppError(
      'public_demo_restricted',
      'GPS file uploads are disabled because everyone shares this public demo.',
      403,
    );
  }
}
