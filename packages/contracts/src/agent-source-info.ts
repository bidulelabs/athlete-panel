import { z } from 'zod';
import { applicationVersionSchema } from './application-version';

const [commitBuild, localBuild] = applicationVersionSchema.options;

// Only the commit can identify upstream source. Keep local fingerprints owner-only.
export const agentSourceInfoSchema = z.union([
  commitBuild.pick({ version: true, kind: true, revision: true }),
  localBuild.pick({ version: true, kind: true }),
]);
