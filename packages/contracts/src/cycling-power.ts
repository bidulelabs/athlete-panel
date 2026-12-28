import { z } from 'zod';
import { dateSchema } from './domain';
import { powerProfileSchema } from './power';

/** The widest stretch of history the section reads at once, in weeks, as the Charts period. */
export const cyclingPowerMaxWeeks = 53;

export const cyclingPowerSummaryInputSchema = z
  .object({
    weekStart: dateSchema,
    weeks: z.number().int().min(1).max(cyclingPowerMaxWeeks),
  })
  .strict();

export const cyclingPowerSummarySchema = z.object({
  /**
   * The athlete's own cycling power over the chosen period: the mean-maximal curve, the
   * critical-power model fitted to it and what it is built on. The model is owned by
   * Activity Records; this plugin only presents it.
   */
  profile: powerProfileSchema.nullable(),
});

export type CyclingPowerSummaryInput = z.infer<typeof cyclingPowerSummaryInputSchema>;
export type CyclingPowerSummary = z.infer<typeof cyclingPowerSummarySchema>;
