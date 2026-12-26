import { z } from 'zod';
import { strengthTargetSchema } from './strength-target';
import { validSportSelection } from './sports';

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
          ? p.loadKg === 0
          : p.target.loadKind === 'external' && p.loadKg > 0)),
    'Use the performed measure and a known external or bodyweight load.',
  );
export type BenchmarkProtocol = z.infer<typeof benchmarkProtocolSchema>;
export const benchmarkDefinitionSchema = z
  .object({
    id: z.uuid(),
    revision: version,
    name: z.string().trim().min(1).max(100),
    sport,
    protocols: z.array(benchmarkProtocolSchema).min(1).max(100),
  })
  .strict();
export type BenchmarkDefinition = z.infer<typeof benchmarkDefinitionSchema>;
