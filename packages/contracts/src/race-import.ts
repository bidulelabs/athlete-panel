import { z } from 'zod';
import { pastRaceDraftSchema } from './past-races';
import { matchRowSchema, RACE_MATCH_BATCH_SIZE } from './race-matching';
import {
  publishedSourceSchema,
  resultSummarySchema,
  resultValuesSchema,
  safeResultsUrl,
} from './race-results';
import { raceProposalStateSchema } from './race-proposals';

export const raceImportLimits = {
  rows: 60,
  page: 10,
  matching: RACE_MATCH_BATCH_SIZE,
  downloads: RACE_MATCH_BATCH_SIZE,
} as const;
const token = z.string().regex(/^[a-f0-9]{64}$/);
const recording = z
  .object({
    activityId: z.uuid(),
    route: z.enum(['none', 'provider', 'tryGarmin', 'keep']),
  })
  .strict();
const result = z
  .object({
    values: resultValuesSchema.refine(
      (v) => Object.keys(v).length > 0,
      'Include at least one result field.',
    ),
    source: z.union([z.literal('owner'), publishedSourceSchema]),
  })
  .strict();
const row = z
  .object({
    ref: z.uuid().describe('Stable row UUID. For a creation use its draftRef.'),
    raceId: z.uuid().optional(),
    create: pastRaceDraftSchema
      .refine(
        (d) => !d.sourceUrl || !!safeResultsUrl(d.sourceUrl),
        'Use a public results URL without private parameters.',
      )
      .optional(),
    link: recording.optional(),
    result: result.optional(),
    evidence: z.string().trim().min(1).max(500),
    skip: z.boolean().optional(),
  })
  .strict()
  .refine(
    (r) => (r.create ? !r.raceId && r.create.draftRef === r.ref : !!r.raceId),
    'Choose an existing race or create one with the same draftRef as the row.',
  );
export type RaceImportRow = z.infer<typeof row>;
const unique = (ids: string[]) => new Set(ids).size === ids.length;
export const raceImportCheckSchema = z
  .object({
    rows: z
      .array(row)
      .min(1)
      .max(raceImportLimits.rows)
      .refine(
        (rows) =>
          unique(rows.map((r) => r.ref)) &&
          unique(rows.flatMap((r) => (r.raceId ? [r.raceId] : []))),
        'Include each reference and race only once.',
      ),
  })
  .strict();
export const raceImportSubmitSchema = raceImportCheckSchema.extend({
  contextDigest: token,
  idempotencyKey: z.uuid(),
  summary: z.string().trim().min(1).max(1500),
  title: z.string().trim().min(1).max(120).optional(),
  replaces: z.array(z.uuid()).min(1).max(10).refine(unique).optional(),
  retryRejected: z.uuid().optional(),
});
export const raceImportStatusQuerySchema = z
  .object({
    proposalId: z.uuid(),
    page: z
      .int()
      .min(1)
      .max(Math.ceil(raceImportLimits.rows / raceImportLimits.page))
      .optional(),
  })
  .strict();

const fields = z
  .array(resultValuesSchema.keyof())
  .max(Object.keys(resultValuesSchema.shape).length)
  .refine(unique);
const choice = z
  .object({
    ref: z.uuid(),
    confirmIdentity: z.boolean(),
    includeTrack: z.boolean(),
    confirmFacts: z.boolean(),
    keepFields: fields,
    replaceFields: fields,
  })
  .strict();
export type ImportChoice = z.infer<typeof choice>;
const inspect = z.object({ id: z.uuid(), digest: token }).strict();
export const raceImportInspectSchema = inspect;
export const raceImportPreviewSchema = inspect.extend({
  contextDigest: token,
  selected: z
    .array(choice)
    .min(1)
    .max(raceImportLimits.rows)
    .refine((list) => unique(list.map((c) => c.ref))),
});
export const raceImportApplySchema = raceImportPreviewSchema.extend({
  version: token,
  idempotencyKey: z.uuid(),
});
const counts = z
  .object({
    selected: z.int().nonnegative(),
    creations: z.int().nonnegative(),
    links: z.int().nonnegative(),
    downloads: z.int().nonnegative(),
    results: z.int().nonnegative(),
  })
  .strict();
const view = z
  .object({
    request: row,
    title: z.string(),
    date: z.iso.date(),
    group: z.enum(['new', 'matched', 'attention', 'skipped', 'unchanged']),
    operations: z.array(z.enum(['create', 'link', 'result'])),
    dependencies: z.array(z.string()),
    reasons: z.array(z.string()),
    identity: z.enum(['clear', 'confirm', 'blocked']),
    recording: matchRowSchema
      .pick({
        recording: true,
        route: true,
        activityId: true,
        expectedLinkRevision: true,
        hasCourse: true,
      })
      .optional(),
    candidate: matchRowSchema.shape.candidates.element.optional(),
    track: z.enum(['download', 'attempt', 'existing', 'local', 'unavailable', 'none']),
    current: resultSummarySchema.optional(),
    discrepancies: resultSummarySchema.shape.discrepancies,
    changed: fields,
    conflicts: fields,
    chosen: choice.optional(),
    resultValues: resultValuesSchema.optional(),
    decision: z.enum(['selected', 'unresolved', 'skipped', 'unchanged', 'applied']),
    watchSeconds: z.number().nullable().optional(),
    designatesSource: z.boolean().optional(),
  })
  .strict();
export type ImportView = z.infer<typeof view>;
export const raceImportProjectionSchema = z
  .object({
    contextDigest: token,
    version: token.optional(),
    refreshed: z.boolean(),
    windows: z.array(
      z.object({ batch: z.int().positive(), size: z.int().positive(), digest: token }).strict(),
    ),
    counts,
    rows: z.array(view).min(1).max(raceImportLimits.rows),
  })
  .strict();
export type ImportProjection = z.infer<typeof raceImportProjectionSchema>;
export const raceImportCapabilitiesSchema = z
  .object({
    from: z.iso.date().nullable(),
    to: z.iso.date(),
    create: z.object({ from: z.iso.date(), to: z.iso.date() }).nullable(),
    history: z
      .object({
        from: z.iso.date(),
        to: z.iso.date(),
        raceIds: z.union([z.literal('all'), z.array(z.uuid())]),
      })
      .nullable(),
    matching: z.union([z.literal('all'), z.array(z.uuid())]).nullable(),
    activities: z.boolean(),
    link: z.boolean(),
    routes: z.boolean(),
    results: z.boolean(),
    published: z.boolean(),
    status: z.boolean(),
    limits: z.object({ rows: z.int(), page: z.int(), matching: z.int(), downloads: z.int() }),
  })
  .strict();
export const raceImportCheckResultSchema = raceImportProjectionSchema.extend({
  capabilities: raceImportCapabilitiesSchema,
});
export const raceImportReceiptSchema = z
  .object({
    id: z.uuid(),
    digest: token,
    status: z.literal('pending'),
    ownerPath: z.string().optional(),
  })
  .strict();
export const raceImportStatusSchema = z
  .object({
    proposalId: z.uuid(),
    status: raceProposalStateSchema,
    ownerPath: z.string(),
    recovery: z.string(),
    counts: counts.optional(),
    nextPage: z.int().positive().nullable(),
    rows: z
      .array(
        z
          .object({
            ref: z.uuid(),
            raceId: z.uuid().optional(),
            decision: z.enum([
              'pending',
              'applied',
              'unresolved',
              'skipped',
              'unchanged',
              'undone',
              'expired',
              'rejected',
              'superseded',
            ]),
            operations: view.shape.operations.optional(),
            downloaded: z.boolean().optional(),
          })
          .strict(),
      )
      .max(raceImportLimits.page),
  })
  .strict();
export const raceImportSavedSchema = z
  .object({
    id: z.uuid(),
    proposalId: z.uuid(),
    receipt: raceImportProjectionSchema,
  })
  .strict();
