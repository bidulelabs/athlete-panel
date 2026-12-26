import { z } from 'zod';
import { comparisonVersion } from './performance-comparison';
export const comparisonMetricSchema = z.enum([
  'official',
  'watch',
  'owner',
  'manual',
  'moving',
  'stops',
  'pace',
  'watchPace',
  'watchDistance',
  'watchAscent',
  'elapsed',
  'distance',
  'ascent',
  'descent',
  'heartRate',
  'cadence',
]);
export const raceComparisonQuerySchema = z
  .object({
    raceIds: z.array(z.uuid()).min(2).max(6),
    baselineId: z.uuid(),
    metric: comparisonMetricSchema,
    detail: z.enum(['results', 'summary', 'intervals', 'splits']).optional(),
    includeSensors: z.boolean().optional(),
    hideResults: z.boolean().optional(),
    hideStructured: z.boolean().optional(),
    hideManual: z.boolean().optional(),
  })
  .strict()
  .refine(
    (q) => new Set(q.raceIds).size === q.raceIds.length && q.raceIds.includes(q.baselineId),
    'Choose distinct races and include the baseline.',
  );
export type RaceComparisonQuery = z.infer<typeof raceComparisonQuerySchema>;
export const raceComparisonEvidenceSchema = z
  .object({
    version: z.literal(comparisonVersion),
    query: raceComparisonQuerySchema,
    digest: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const comparisonCitationSchema = raceComparisonEvidenceSchema.extend({
  targetRaceId: z.uuid(),
});
export type ComparisonCitation = z.infer<typeof comparisonCitationSchema>;
export function raceComparisonPath(q: RaceComparisonQuery) {
  const params = new URLSearchParams({
    compare: q.raceIds.join(','),
    baseline: q.baselineId,
    metric: q.metric,
  });
  if (q.detail) params.set('detail', q.detail);
  for (const key of ['includeSensors', 'hideResults', 'hideStructured', 'hideManual'] as const)
    if (q[key]) params.set(key, '1');
  return '/races?' + params.toString();
}
export function comparisonFromSearch(search: string) {
  const p = new URLSearchParams(search);
  return raceComparisonQuerySchema.safeParse({
    raceIds: p.get('compare')?.split(','),
    baselineId: p.get('baseline'),
    metric: p.get('metric'),
    detail: p.get('detail') ?? undefined,
    ...Object.fromEntries(
      ['includeSensors', 'hideResults', 'hideStructured', 'hideManual']
        .filter((k) => p.get(k) === '1')
        .map((k) => [k, true]),
    ),
  });
}
