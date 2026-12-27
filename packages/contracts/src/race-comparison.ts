import { z } from 'zod';
import { performanceComparisonSchema, sectionChangeSchema } from './performance-comparison';
import { raceTypeSchema } from './race-type';
import { intervalStatsSchema, recordingStampSchema } from './race-intervals';
import { splitRowSchema } from './race-splits';

import { raceComparisonEvidenceSchema } from './comparison-query';
const race = z
  .object({
    id: z.uuid(),
    date: z.iso.date(),
    title: z.string(),
    type: raceTypeSchema,
    status: z.enum(['finished', 'dnf', 'dns', 'unknown']),
    distanceMeters: z.number().nonnegative().nullable(),
    ascentMeters: z.number().nonnegative().nullable(),
    distanceSource: z.enum(['edition', 'watch', 'manual', 'reported', 'measured']).nullable(),
    available: z.array(z.string().max(80)).max(10),
  })
  .strict();
export const comparisonOptionsQuerySchema = z
  .object({
    raceId: z.uuid(),
    search: z.string().trim().max(100).optional(),
    page: z.int().min(1).max(10000).optional(),
  })
  .strict();
export const comparisonOptionsSchema = z
  .object({
    selected: race,
    options: z.array(race.extend({ reasons: z.array(z.string()).max(12) })).max(20),
    pages: z.int().nonnegative(),
  })
  .strict();
export type ComparisonOptions = z.infer<typeof comparisonOptionsSchema>;

const effort = z
  .object({
    stamp: recordingStampSchema,
    source: z.string().max(80),
    format: z.enum(['fit', 'gpx']),
    partial: z.boolean(),
    pauseBasis: z.enum(['timer', 'detected']),
    totals: intervalStatsSchema,
    sections: z
      .array(
        splitRowSchema.extend({
          id: z.string().regex(/^(?:halves|km|terrain)-[1-9]\d{0,5}(?:@\d+(?:\.\d+)?)?$/),
        }),
      )
      .max(88),
    within: z.array(sectionChangeSchema).max(10),
    exclusions: z.array(z.string().max(240)).max(12),
  })
  .strict();
export type ComparisonEffort = z.infer<typeof effort>;
export const raceComparisonResultSchema = z
  .object({
    result: performanceComparisonSchema,
    races: z
      .array(race.extend({ effort: effort.optional() }))
      .min(2)
      .max(6),
    ownerPath: z.string().startsWith('/races?compare=').max(1024),
    evidence: raceComparisonEvidenceSchema,
    method: z.array(z.string().max(320)).max(10),
  })
  .strict();
export type RaceComparison = z.infer<typeof raceComparisonResultSchema>;
