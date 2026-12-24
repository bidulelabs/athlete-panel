import { z } from 'zod';
import { importProviderSchema } from './domain';
import { appleHealthConnectionSchema } from './apple-health';

const fileProvider = z.enum(['coros', 'igpsport']);
export const activitySourceChoiceSchema = z.object({ source: importProviderSchema }).strict();
export const chooseActivitySourceInputSchema = z.union([
  activitySourceChoiceSchema,
  z.object({ source: fileProvider, fileImport: z.literal(true) }).strict(),
]);
export const activitySourceChoicesSchema = z
  .array(importProviderSchema)
  .max(importProviderSchema.options.length);
export const activitySourcesSchema = z
  .object({
    selected: activitySourceChoicesSchema,
    connected: activitySourceChoicesSchema.optional(),
    fileImports: z.array(fileProvider).max(2).optional(),
    paused: activitySourceChoicesSchema.optional(),
    appleHealth: appleHealthConnectionSchema.nullable(),
  })
  .strict();

export type ActivitySources = z.infer<typeof activitySourcesSchema>;
