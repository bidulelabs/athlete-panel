import { AppError } from '../packages/host/src/errors';
import { isPublicDemo } from '../packages/host/src/public-demo';

export const restrictedDemoOperations: ReadonlySet<string> = new Set([
  'host/plugins',
  'garmin/configure',
  'garmin/set-key-expiry',
  'garmin/disconnect',
  'apple-health/issue-token',
  'agent-bridge/grant',
  'agent-bridge/approve-connection',
]);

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
