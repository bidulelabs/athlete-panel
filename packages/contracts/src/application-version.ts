import { z } from 'zod';

const version = z
  .string()
  .max(128)
  .regex(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/);
export const applicationVersionSchema = z.union([
  z.strictObject({
    version,
    kind: z.literal('commit'),
    revision: z.string().regex(/^[a-f0-9]{40}$/),
  }),
  z.strictObject({
    version,
    kind: z.enum(['source', 'source-at-startup']),
    revision: z.string().regex(/^[a-f0-9]{64}$/),
  }),
]);
export type ApplicationVersion = z.infer<typeof applicationVersionSchema>;
