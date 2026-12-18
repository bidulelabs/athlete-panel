import { z } from 'zod';
import { importProviderSchema } from './domain';
import { appleHealthConnectionSchema } from './apple-health';

export const activitySourceChoiceSchema = z.object({ source: importProviderSchema }).strict();
export const activitySourceChoicesSchema = z.array(importProviderSchema).max(2);
export const activitySourcesSchema = z
  .object({
    selected: activitySourceChoicesSchema,
    appleHealth: appleHealthConnectionSchema.nullable(),
  })
  .strict();

export type ActivitySources = z.infer<typeof activitySourcesSchema>;
