import { intervalEvidenceSchema } from './race-intervals';
import { z } from 'zod';

export const raceReviewOutcomes = [
  'finished',
  'didNotFinish',
  'stoppedAtStation',
  'missedCutoff',
  'didNotStart',
] as const;
const rank = z.number().int().positive().nullable();
// Older reviews may contain links with parameters. Load them unchanged, but never
// return them on a scoped read, copy them into evidence, or offer them as links.
export const legacyResultsUrl = z
  .string()
  .trim()
  .max(2048)
  .url()
  .regex(/^https?:\/\//i)
  .nullable();
export function safeResultsUrl(value?: string | null) {
  if (!value || !/^https?:\/\/[a-z0-9.-]+(\/[^?#\\\s]*)?$/i.test(value)) return null;
  try {
    const { hostname } = new URL(value);
    if (
      !/^(?:[a-z0-9-]+\.)+[a-z]{2,}$/i.test(hostname) ||
      /\.(local|internal|localhost|lan|home)$/i.test(hostname) ||
      /[?#@<>\p{C}]|%(?:[a-f0-9]{2})|(?:token|secret|password|signature|session|bearer)[=/:]/iu.test(
        decodeURIComponent(value),
      )
    )
      return null;
    return value;
  } catch {
    return null;
  }
}
const publicUrl = z
  .string()
  .trim()
  .max(2048)
  .refine(
    (value) => !!safeResultsUrl(value),
    'Use a public results link without credentials, parameters or fragments.',
  );
const label = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[\p{L}\p{N}\p{M} .,\u2019'()+&/_–-]+$/u, 'Use a short published label only.');
const reference = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .regex(/^[\p{L}\p{N}_.-]+$/u, 'Use a bib or public ID.');
// Share the exact import contract. An imported identity must be selectable without normalizing it.
export const raceEditionTextSchema = z.string().trim().min(1).max(120);
export const resultDesignationSchema = z
  .object({
    kind: z.enum(['organizer', 'directory']),
    provider: label,
    url: publicUrl,
    eventName: z.string().trim().min(1).max(255),
    date: z.iso.date(),
    variant: raceEditionTextSchema,
    editionRef: raceEditionTextSchema.optional(),
    runnerRef: reference,
  })
  .strict();
export type ResultDesignation = z.infer<typeof resultDesignationSchema>;
export const publishedSourceSchema = resultDesignationSchema.extend({ checkedOn: z.iso.date() });
export type PublishedSource = z.infer<typeof publishedSourceSchema>;

const count = z.int().nonnegative().nullable();
export const publishedFields = {
  genderLabel: label.nullable(),
  genderRank: rank,
  genderFieldSize: rank,
  categoryLabel: label.nullable(),
  finishers: count,
  starters: count,
  dnfs: count,
  winnerGapSeconds: count,
  raceScore: z.number().nonnegative().nullable(),
  scoreProvider: label.nullable(),
  distanceClass: label.nullable(),
  publishedDistanceMeters: z.number().positive().nullable(),
  publishedAscentMeters: z.number().nonnegative().nullable(),
};
export const resultFields = {
  ...z.object(publishedFields).partial().shape,
  officialSeconds: z.number().int().positive().nullable(),
  overallRank: rank,
  overallFieldSize: rank,
  categoryRank: rank,
  categoryFieldSize: rank,
  resultsUrl: publicUrl.nullable(),
  partialDistanceMeters: z.number().finite().nonnegative().nullable(),
};
export const resultPatchFields = {
  outcome: z.enum(raceReviewOutcomes).nullable(),
  ...resultFields,
};
export const resultValuesSchema = z.object(resultPatchFields).partial().strict();
export type ResultField = keyof typeof resultPatchFields;
export const resultKeys = Object.keys(resultPatchFields) as ResultField[];
export const resultLabels = {
  outcome: 'Outcome',
  officialSeconds: 'Official time',
  overallRank: 'Overall place',
  overallFieldSize: 'Overall field size',
  genderLabel: 'Gender classification',
  genderRank: 'Gender place',
  genderFieldSize: 'Gender field size',
  categoryLabel: 'Category label',
  categoryRank: 'Category place',
  categoryFieldSize: 'Category field size',
  resultsUrl: 'Results URL',
  partialDistanceMeters: 'Partial distance (m)',
  finishers: 'Finishers',
  starters: 'Starters',
  dnfs: 'DNFs',
  winnerGapSeconds: 'Gap to winner (s)',
  raceScore: 'Race score',
  scoreProvider: 'Score provider',
  distanceClass: 'Distance class',
  publishedDistanceMeters: 'Published distance (m)',
  publishedAscentMeters: 'Published climb (m)',
} satisfies Record<ResultField, string>;
export const resultEvidenceSchema = z
  .object({
    source: z.union([z.literal('owner'), publishedSourceSchema]),
    values: resultValuesSchema,
    status: z.enum(['confirmed', 'legacy']),
    recordedOn: z.iso.date().optional(),
    revision: z.int().positive(),
  })
  .strict();
export type ResultEvidence = z.infer<typeof resultEvidenceSchema>;
export const raceResultCommandSchema = z
  .object({
    action: z.literal('raceResult.patch'),
    raceId: z.uuid(),
    source: z.union([z.literal('owner'), publishedSourceSchema]),
    values: resultValuesSchema,
    replaceFields: z.array(resultValuesSchema.keyof()).min(1).max(resultKeys.length).optional(),
    suggestedLessons: z
      .array(
        z
          .object({
            kind: z.enum(['repeat', 'change']),
            evidence: intervalEvidenceSchema.optional(),
            text: z.string().trim().min(1).max(500),
          })
          .strict(),
      )
      .min(1)
      .max(20)
      .optional(),
  })
  .strict()
  .refine(
    (c) => Object.keys(c.values).length > 0 || !!c.suggestedLessons,
    'Supply a result change or a lesson suggestion.',
  );
// Only persisted proposals may include a pre-upgrade link. Review and Apply block it.
export const storedRaceResultCommandSchema = raceResultCommandSchema.safeExtend({
  values: resultValuesSchema.extend({ resultsUrl: legacyResultsUrl.optional() }),
});
export type RaceResultCommand = z.infer<typeof raceResultCommandSchema>;

export const resultSummarySchema = z
  .object({
    ...resultPatchFields,
    resultsUrlWithheld: z.literal(true).optional(),
    designation: resultDesignationSchema.optional(),
    evidence: z.array(resultEvidenceSchema).optional(),
    discrepancies: z.array(z.string()).optional(),
    snapshot: z.enum(['beforeStart', 'afterStart', 'unknown']).nullable(),
    forecastSeconds: z.number().nonnegative().nullable(),
    watch: z
      .object({
        startedAt: z.string(),
        durationSeconds: z.number().nullable(),
        distanceMeters: z.number().nullable(),
        ascentMeters: z.number().nullable(),
        averageHeartRate: z.number().nullable(),
        paceSecondsPerKm: z.number().nullable(),
        differenceSeconds: z.number().nullable(),
      })
      .strict()
      .optional(),
    contextDigest: z.string().length(64).optional(),
  })
  .strict();
export type RaceResultSummary = z.infer<typeof resultSummarySchema>;
