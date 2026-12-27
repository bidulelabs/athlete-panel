import { z } from 'zod';

const version = z
  .string()
  .max(128)
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
const commitBuild = z.strictObject({
  version,
  kind: z.literal('commit'),
  revision: z.string().regex(/^[a-f0-9]{40}$/),
});
const sourceKind = z.enum(['source', 'source-at-startup']);
export const applicationVersionSchema = z.union([
  commitBuild,
  z.strictObject({
    version,
    kind: sourceKind,
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
export type ApplicationVersion = z.infer<typeof applicationVersionSchema>;

// Local source fingerprints are owner-only and cannot identify an upstream commit.
export const agentSourceInfoSchema = z.union([
  commitBuild,
  z.strictObject({ version, kind: sourceKind }),
]);
