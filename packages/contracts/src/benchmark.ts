import { z } from 'zod';
import { equipmentLoadMatches } from './equipment';
import { strengthTargetSchema } from './strength-target';
import { validSportSelection } from './sports';

export const benchmarkLimits = { versions: 100, links: 1000, tests: 12 } as const;

const sport = z
  .string()
  .min(1)
  .max(100)
  .refine((sport) => validSportSelection({ sport }));
const version = z.number().int().positive();
const timing = z.literal('elapsed');
const higher = z.literal('higher');
export const benchmarkProtocolSchema = z
  .discriminatedUnion('metric', [
    z
      .object({
        metric: z.literal('averagePower'),
        unit: z.literal('W'),
        timing,
        direction: higher,
        durationSeconds: z.number().int().min(1).max(86400),
      })
      .strict(),
    z
      .object({
        metric: z.literal('climbTime'),
        unit: z.literal('s'),
        timing,
        direction: z.literal('lower'),
        distanceMeters: z.number().positive().max(500000),
        confirmation: z.literal('same climb'),
      })
      .strict(),
    z
      .object({
        metric: z.literal('firstSet'),
        unit: z.enum(['reps', 's']),
        timing: z.literal('performed'),
        direction: higher,
        target: strengthTargetSchema,
        loadKg: z.number().nonnegative(),
      })
      .strict(),
  ])
  .refine(
    (p) =>
      p.metric !== 'firstSet' ||
      (p.unit === (p.target.measure === 'hold' ? 's' : 'reps') &&
        (p.target.loadKind === 'bodyweight'
          ? p.loadKg === 0 && !p.target.equipment.some((row) => row.unitWeightKg != null)
          : p.target.loadKind === 'external' &&
            p.loadKg > 0 &&
            !p.target.equipment.some((row) => row.equipmentId === 'bodyweight'))),
    'Use the performed measure and a known external or bodyweight load.',
  )
  .refine(
    (p) => p.metric !== 'firstSet' || equipmentLoadMatches(p.target.equipment, p.loadKg),
    'The benchmark load must match the equipment weights.',
  );
export type BenchmarkProtocol = z.infer<typeof benchmarkProtocolSchema>;
export const benchmarkDefinitionSchema = z
  .object({
    id: z.uuid(),
    revision: version,
    name: z.string().trim().min(1).max(100),
    sport,
    protocols: z.array(benchmarkProtocolSchema).min(1).max(benchmarkLimits.versions),
  })
  .strict();
export type BenchmarkDefinition = z.infer<typeof benchmarkDefinitionSchema>;

const uuid = z.uuid();
const selection = z
  .object({
    workoutId: uuid.optional(),
    activityId: uuid.optional(),
    exerciseId: z.union([uuid, z.string().regex(/^slot-(?:[1-9]\d?|100)$/)]).optional(),
    lap: z.number().int().min(1).max(1000).optional(),
    confirmedClimb: z.literal(true).optional(),
  })
  .strict()
  .refine(
    (s) =>
      !!(s.workoutId || s.activityId) &&
      (!s.exerciseId || s.workoutId) &&
      (!s.lap || s.activityId) &&
      (!s.confirmedClimb || (s.activityId && !s.exerciseId)),
  );
const link = z.object({ attemptId: uuid, protocolVersion: version, source: selection }).strict();
export const benchmarkSchema = benchmarkDefinitionSchema.extend({
  links: z.array(link).max(benchmarkLimits.links),
});
export type Benchmark = z.infer<typeof benchmarkSchema>;
export type BenchmarkLink = z.infer<typeof link>;
export const benchmarkQuerySchema = z
  .object({ benchmarkId: uuid.optional(), activityId: uuid.optional(), workoutId: uuid.optional() })
  .strict();
export type BenchmarkQuery = z.infer<typeof benchmarkQuerySchema>;
const existing = { id: uuid, expectedRevision: version };
export const benchmarkCommandSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('benchmark.define'),
      id: uuid,
      name: benchmarkDefinitionSchema.shape.name,
      sport,
      protocol: benchmarkProtocolSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('benchmark.revise'),
      ...existing,
      protocol: benchmarkProtocolSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal('benchmark.attach'),
      ...existing,
      attemptId: uuid,
      source: selection,
      sourceRevision: z.string().length(64).optional(),
    })
    .strict(),
  z.object({ action: z.literal('benchmark.detach'), ...existing, attemptId: uuid }).strict(),
  z
    .object({
      action: z.literal('benchmark.schedule'),
      ...existing,
      tests: z
        .array(z.object({ date: z.iso.date(), workoutId: uuid, attemptId: uuid }).strict())
        .min(1)
        .max(benchmarkLimits.tests),
    })
    .strict(),
]);
export type BenchmarkCommand = z.infer<typeof benchmarkCommandSchema>;
export const benchmarkGrantSchema = z
  .object({
    results: z.boolean(),
    define: z.boolean(),
    link: z.boolean(),
    schedule: z.boolean(),
    sports: z.array(sport).min(1).max(100).optional(),
    activityIds: z.array(uuid).max(500).optional(),
  })
  .strict()
  .refine((g) => !g.link || g.results, 'Share results before permitting attempt changes.');
export type BenchmarkGrant = z.infer<typeof benchmarkGrantSchema>;
export function describeBenchmarks(
  g: BenchmarkGrant,
  recordings: readonly { id: string; localDate: string; title: string }[] = [],
) {
  return [
    'Benchmarks · definitions',
    g.results && 'results',
    g.define && 'propose protocols',
    g.link && 'propose attaching or detaching attempts',
    g.schedule && 'propose repeat dates',
    g.sports?.join(' / '),
    g.activityIds &&
      (g.activityIds
        .map((id) => {
          const a = recordings.find((r) => r.id === id);
          return a ? a.title + ' · ' + a.localDate : id;
        })
        .join(' / ') ||
        'No recordings'),
  ]
    .filter(Boolean)
    .join(', ');
}
