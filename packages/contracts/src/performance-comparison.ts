import { z } from 'zod';

// Independent of race selection, race outcomes and any plugin implementation.
// Keep the original SI observations alongside every signed, baseline-relative change.
export const comparisonVersion = 1 as const;
const amount = z.number().nonnegative();
const key = z.string().min(1).max(100);
export const comparisonRowSchema = z
  .object({
    metric: key,
    source: key,
    unit: z.enum(['s', 's/km', 'm', 'm/h', 'bpm', 'cycles/min', '%', 'W', 'reps']),
    basis: key,
    lowerIsBetter: z.boolean(),
    baseline: amount.nullable(),
    value: amount.nullable(),
    delta: z.number().nullable(),
    percent: z.number().nullable(),
    exclusion: z.string().max(240).nullable(),
  })
  .strict();
export type ComparisonRow = z.infer<typeof comparisonRowSchema>;

export const sectionChangeSchema = z
  .object({
    baselineSection: key,
    section: key,
    commonMeters: amount,
    method: z.enum(['distance', 'directed overlap', 'similar slopes']),
    rows: z.array(comparisonRowSchema).min(1).max(16),
  })
  .strict();
export type SectionChange = z.infer<typeof sectionChangeSchema>;

const pair = z
  .object({
    id: key,
    match: z.enum(['same course', 'shared sections', 'broadly similar', 'uncertain']),
    reasons: z.array(z.string().max(240)).max(12),
    rows: z.array(comparisonRowSchema).max(32),
    sections: z.array(sectionChangeSchema).max(80),
    exclusions: z.array(z.string().max(240)).max(16),
  })
  .strict();
export type PerformancePair = z.infer<typeof pair>;
export const performanceComparisonSchema = z
  .object({
    version: z.literal(comparisonVersion),
    baselineId: key,
    metric: key,
    sources: z
      .array(
        z
          .object({
            id: key,
            date: z.iso.date(),
            revision: key,
            ownerPath: z.string().startsWith('/').max(5000),
            coverage: z.string().max(240),
          })
          .strict(),
      )
      .min(2)
      .max(6),
    pairs: z.array(pair).min(1).max(5),
    trend: z
      .array(
        z
          .object({
            id: key,
            date: z.iso.date(),
            value: amount,
            unit: comparisonRowSchema.shape.unit,
          })
          .strict(),
      )
      .max(6),
  })
  .strict()
  .refine(({ sources, baselineId, pairs, trend }) => {
    const ids = new Set(sources.map((s) => s.id));
    const others = new Set(pairs.map((p) => p.id));
    return (
      ids.size === sources.length &&
      ids.has(baselineId) &&
      !others.has(baselineId) &&
      others.size === pairs.length &&
      pairs.length === ids.size - 1 &&
      pairs.every((p) => ids.has(p.id)) &&
      (!trend.length ||
        (trend.length >= 3 &&
          new Set(trend.map((t) => t.id)).size === trend.length &&
          trend.every(
            (t, i) =>
              sources.some((s) => s.id === t.id && s.date === t.date) &&
              (!i || t.date >= trend[i - 1]!.date),
          )))
    );
  }, 'Select distinct sources and compare each against the chosen baseline.');
export type PerformanceComparison = z.infer<typeof performanceComparisonSchema>;
