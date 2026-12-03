import { AppError } from '../packages/host/src/errors';
import { isPublicDemo } from '../packages/host/src/public-demo';

const restricted = new Set([
  'garmin/configure',
  'garmin/set-key-expiry',
  'garmin/disconnect',
  'apple-health/issue-token',
  'agent-bridge/grant',
  'agent-bridge/approve-connection',
]);

export function requireDemoOperationAllowed(plugin: string, operation: string) {
  if (isPublicDemo() && restricted.has(`${plugin}/${operation}`)) {
    throw new AppError(
      'public_demo_restricted',
      'This action is unavailable in the public demo.',
      403,
    );
  }
}
