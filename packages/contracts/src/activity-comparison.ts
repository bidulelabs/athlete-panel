import { conditionGroupingSchema, conditionGroupsSchema } from './effort-conditions';
import { z } from 'zod';
import { benchmarkAttemptRefSchema } from './benchmark-attempt';
import {
  comparisonVersion,
  performanceComparisonSchema,
  comparisonRowSchema,
} from './performance-comparison';
import { intervalSchema, intervalStatsSchema } from './race-intervals';

export const comparisonSensorSchema = z.enum(['power', 'heartRate', 'cadence']);
export type ComparisonSensor = z.infer<typeof comparisonSensorSchema>;
const sensors = z
  .array(comparisonSensorSchema)
  .max(3)
  .refine((v) => new Set(v).size === v.length);
export const activityComparisonGrantSchema = z
  .object({
    heartRateReadings: z.literal(true).optional(),
    gpsCoordinates: z.literal(true).optional(),
    recordings: z.union([
      z.literal('all'),
      z
        .array(z.object({ id: z.uuid(), sensors }).strict())
        .min(1)
        .max(20)
        .refine((v) => new Set(v.map((s) => s.id)).size === v.length),
    ]),
    sensors,
  })
  .strict()
  .refine((v) => !v.heartRateReadings || v.sensors.includes('heartRate'))
  .refine(
    (v) =>
      v.recordings === 'all' ||
      v.recordings.length >= 2 ||
      v.gpsCoordinates ||
      (v.heartRateReadings && v.recordings[0]?.sensors.includes('heartRate')),
    'Choose two recordings for comparisons or one with individual readings or GPS.',
  )
  .refine(
    (v) =>
      v.recordings === 'all' ||
      v.recordings.every((r) => r.sensors.every((s) => v.sensors.includes(s))),
  );
export type ActivityComparisonGrant = z.infer<typeof activityComparisonGrantSchema>;
export const sensorNames = { power: 'Power', heartRate: 'Heart rate', cadence: 'Cadence' };
export function describeSampleAccess(g: ActivityComparisonGrant) {
  return (
    (g.heartRateReadings &&
    (g.recordings === 'all' || g.recordings.some((r) => r.sensors.includes('heartRate')))
      ? 'Individual heart rate readings shared. '
      : 'Individual heart rate readings excluded. ') +
    (g.gpsCoordinates
      ? 'Exact GPS coordinates shared. Routes can reveal your home and regular stops.'
      : 'GPS coordinates excluded.')
  );
}
export function describeActivityComparison(
  g: ActivityComparisonGrant,
  activities: readonly { id: string; title?: string | null; localDate: string }[] = [],
) {
  const name = (id: string) => {
    const item = activities.find((a) => a.id === id);
    return item?.title ? item.title + ' · ' + item.localDate : id;
  };
  const names = (list: ComparisonSensor[]) =>
    list.map((s) => sensorNames[s]).join(', ') || 'No sensors';
  return (
    'Activity comparisons · ' +
    (g.recordings === 'all'
      ? 'All recordings in shared dates · ' + names(g.sensors)
      : g.recordings.map((r) => name(r.id) + ' · ' + names(r.sensors)).join(' / ')) +
    '. ' +
    describeSampleAccess(g)
  );
}

const revision = z.string().regex(/^[0-9a-f]{64}$/);
const sport = z.string().min(1).max(100);
const amount = z.number().nonnegative();
const source = z.object({ id: z.uuid(), revision, from: amount.max(10000000) }).strict();
export const activityComparisonOptionsQuerySchema = z
  .object({
    id: z.uuid().optional(),
    sport: sport.optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    page: z.int().min(1).max(5000).optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to);
const option = source.omit({ from: true }).extend({
  date: z.iso.date(),
  sport,
  provider: z.string().max(32),
  title: z.string().max(512).optional(),
  durationSeconds: amount.nullable(),
  elapsedSeconds: amount.positive().optional(),
  distanceMeters: amount.nullable(),
  recorded: z.boolean(),
});
export type ActivityComparisonOption = z.infer<typeof option>;
export const activityComparisonOptionsSchema = z
  .object({
    selected: option.optional(),
    options: z.array(option).max(20),
    more: z.boolean(),
  })
  .strict();
export const activityComparisonQuerySchema = z
  .object({
    version: z.literal(comparisonVersion),
    conditions: conditionGroupingSchema.optional(),
    sources: z.array(source).min(2).max(6),
    baselineId: z.uuid(),
    sport: sport.regex(/^[a-zA-Z0-9_-]+$/),
    metric: z.enum([
      'elapsed',
      'moving',
      'stops',
      'pace',
      'distance',
      'power',
      'heartRate',
      'cadence',
    ]),
    direction: z.enum(['lower', 'higher', 'context']),
    method: z.enum(['equal distance', 'equal time', 'confirmed section', 'similar gradient']),
    length: z.number().min(30).max(1000000),
    window: z.object({ from: amount, to: amount }).strict().optional(),
    sensors,
  })
  .strict()
  .refine((q) => {
    const ids = new Set(q.sources.map((s) => s.id));
    const time = q.method === 'equal time';
    const length = q.window ? q.window.to - q.window.from : q.length;
    return (
      ids.has(q.baselineId) &&
      ids.size === q.sources.length &&
      length >= (time ? 30 : 100) &&
      (!q.window || q.window.to <= q.length) &&
      (time ? !['elapsed', 'pace'].includes(q.metric) : q.metric !== 'distance') &&
      q.direction ===
        (['cadence', 'heartRate'].includes(q.metric)
          ? 'context'
          : ['distance', 'power'].includes(q.metric)
            ? 'higher'
            : 'lower')
    );
  }, 'Choose distinct recordings, a selected baseline, a compatible metric and a measured interval of at least 100 m or 30 s.');
export type ActivityComparisonQuery = z.infer<typeof activityComparisonQuerySchema>;
const attempts = benchmarkAttemptRefSchema
  .array()
  .min(2)
  .max(6)
  .refine(
    (items) =>
      items.every(
        (a) =>
          a.activityId &&
          !a.exerciseId &&
          a.benchmarkId === items[0]!.benchmarkId &&
          a.protocolVersion === items[0]!.protocolVersion,
      ) && new Set(items.map((a) => a.activityId)).size === items.length,
    'Choose distinct recorded attempts from one protocol.',
  );
export const activityAttemptQuerySchema = z
  .object({ attempts, stamp: revision.optional() })
  .strict();
export const activityComparisonRequestSchema = z.union([
  activityComparisonQuerySchema,
  activityAttemptQuerySchema,
]);
export type ActivityComparisonRequest = z.infer<typeof activityComparisonRequestSchema>;
const summary = z.object({ mean: amount.nullable(), coveredSeconds: amount }).strict();
const interval = option.extend({
  bounds: intervalSchema,
  sampleSeconds: amount.nullable(),
  gradePercent: z.number().nullable(),
  // The clock may still support an independent sensor average.
  protocolCoverage: z.string().max(240).optional(),
  distanceExclusion: z.string().max(240).optional(),
  stats: intervalStatsSchema.omit({ sensors: true }).nullable(),
  sensors: z
    .object({
      power: summary.optional(),
      heartRate: summary.optional(),
      cadence: summary.optional(),
    })
    .strict(),
  exclusions: z.array(z.string().max(240)).max(12),
});
export type ActivityInterval = z.infer<typeof interval>;
export const activityComparisonEvidenceSchema = z
  .object({
    version: z.literal(comparisonVersion),
    conditions: conditionGroupsSchema.optional(),
    query: activityComparisonQuerySchema,
    digest: revision,
    protocol: z
      .object({ attempts, protocolRevision: revision, stamp: revision })
      .strict()
      .optional(),
    observations: z
      .array(
        z
          .object({
            id: z.uuid(),
            date: z.iso.date(),
            bounds: intervalSchema,
            value: amount.nullable(),
            exclusion: z.string().max(240).nullable(),
          })
          .strict(),
      )
      .min(2)
      .max(6),
    unit: comparisonRowSchema.shape.unit,
  })
  .strict();
export type ActivityComparisonEvidence = z.infer<typeof activityComparisonEvidenceSchema>;
export const activityComparisonResultSchema = z
  .object({
    result: performanceComparisonSchema,
    intervals: z.array(interval).min(2).max(6),
    matches: z
      .array(
        z
          .object({
            id: z.uuid(),
            improved: z.boolean().nullable(),
            status: z.enum(['exact', 'approximate', 'incompatible', 'insufficient coverage']),
          })
          .strict(),
      )
      .min(1)
      .max(5),
    evidence: activityComparisonEvidenceSchema,
    ownerPath: z.string().startsWith('/activities?').max(5000),
    limitations: z.array(z.string().max(240)).max(10),
    // Only the owner receives the reduced difference plot. Stops are
    // relative to the full section on the same axis as its points.
    plot: z
      .object({
        points: z
          .array(
            z.object({ at: amount, elapsed: z.number(), moving: z.number().nullable() }).strict(),
          )
          .min(2)
          .max(101),
        stops: z
          .array(
            z
              .object({
                sourceId: z.uuid(),
                from: amount,
                to: amount,
                durationSeconds: z.number().positive(),
              })
              .strict(),
          )
          .max(200),
        omittedStops: z.int().nonnegative(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type ActivityComparison = z.infer<typeof activityComparisonResultSchema>;
export function activityComparisonPath(query: ActivityComparisonRequest) {
  return '/activities?' + new URLSearchParams({ compareActivities: JSON.stringify(query) });
}
export function activityEvidenceRequest(
  evidence: ActivityComparisonEvidence,
): ActivityComparisonRequest {
  const p = evidence.protocol;
  return p ? { attempts: p.attempts, stamp: p.stamp } : evidence.query;
}
export function activityComparisonFromLink(value: string) {
  try {
    return activityComparisonRequestSchema.safeParse(JSON.parse(value)).data;
  } catch {
    return undefined;
  }
}
