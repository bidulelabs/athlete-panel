import { z } from 'zod';
import { importProviderSchema } from './domain';
import { appleHealthConnectionSchema } from './apple-health';

export const activitySourceChoiceSchema = z.object({ source: importProviderSchema }).strict();
export const activitySourceChoicesSchema = z
  .array(importProviderSchema)
  .max(importProviderSchema.options.length);
export const activitySourcesSchema = z
  .object({
    selected: activitySourceChoicesSchema,
    connected: activitySourceChoicesSchema.optional(),
    appleHealth: appleHealthConnectionSchema.nullable(),
  })
  .strict();

export type ActivitySources = z.infer<typeof activitySourcesSchema>;
