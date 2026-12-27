import { raceFeedbackSchema, limitationCountsSchema } from './reported-feedback';
import { comparisonCitationSchema } from './comparison-query';
import { raceProposalHintSchema } from './race-proposals';
import { resultSummarySchema } from './race-results';
import { z } from 'zod';
import { raceTypeSchema } from './race-type';

export const raceEditionSchema = z
  .object({
    series: z.string().trim().min(1).max(100),
    variant: z.string().trim().min(1).max(100),
    distanceMeters: z.number().int().positive().max(2000000),
  })
  .strict();

const ids = z
  .array(z.uuid())
  .min(1)
  .max(100)
  .refine((a) => new Set(a).size === a.length, 'Choose each race once.');
export const raceHistoryGrantSchema = z
  .object({
    read: z.literal(true),
    from: z.iso.date(),
    to: z.iso.date(),
    raceIds: z.union([z.literal('all'), ids]),
    managePastRaces: z.object({ from: z.iso.date(), to: z.iso.date() }).strict().optional(),
    raceAnalysis: z
      .object({
        read: z.literal(true),
        intervals: z.literal(true).optional(),
        splits: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    raceSensors: z
      .object({
        read: z.literal(true),
        intervals: z.literal(true).optional(),
        splits: z.literal(true).optional(),
      })
      .strict()
      .optional(),
    raceIntake: z
      .object({ read: z.literal(true) })
      .strict()
      .optional(),
    raceFeedback: z
      .object({ read: z.literal(true), propose: z.literal(true).optional() })
      .strict()
      .optional(),
    raceLessons: z
      .object({ propose: z.literal(true) })
      .strict()
      .optional(),
    raceResults: z
      .object({
        read: z.literal(true),
        structured: z.literal(true).optional(),
        published: z.literal(true).optional(),
        propose: z.literal(true).optional(),
      })
      .strict()
      .optional(),
  })
  .strict()
  .refine(
    (v) => !v.raceSensors || !!v.raceAnalysis,
    'Share recording analysis before sensor coverage.',
  )
  .refine(
    (v) => !v.raceSensors?.splits || !!v.raceAnalysis?.splits,
    'Share recorded splits before split sensor summaries.',
  )
  .refine(
    (v) => !v.raceSensors?.intervals || !!v.raceAnalysis?.intervals,
    'Share recording intervals before sensor summaries.',
  )
  .refine(
    (v) => !v.raceResults?.published || !!v.raceResults.structured,
    'Share structured results before sharing published evidence.',
  )
  .refine(
    (v) => !v.raceResults?.propose || !!v.raceResults.structured,
    'Share structured results before allowing result proposals.',
  )
  .refine(
    (v) => !v.raceLessons || !!v.raceResults?.propose,
    'Allow result proposals before lesson suggestions.',
  )
  .refine((v) => v.from <= v.to, 'Choose an ordered race history period.')
  .refine(
    (v) =>
      !v.managePastRaces ||
      (v.raceIds === 'all' &&
        v.from <= v.managePastRaces.from &&
        v.managePastRaces.from <= v.managePastRaces.to &&
        v.managePastRaces.to <= v.to),
    'Creation requires all races in the approved date range and a past period within it.',
  );
export const raceResultContextSchema = z
  .object({
    kind: z.literal('raceResult'),
    comparisonEvidence: comparisonCitationSchema.optional(),
    scope: raceHistoryGrantSchema,
    digest: z.string().length(64),
  })
  .strict();
export type RaceHistoryGrant = z.infer<typeof raceHistoryGrantSchema>;

export const historyMissing = z.enum(['result', 'activity', 'review', 'route', 'any']);
const status = z.enum(['finished', 'dnf', 'dns', 'unknown']);
const measurement = z.number().nonnegative().nullable();
const source = z.enum(['official', 'owner', 'watch', 'manual']);
export const raceHistoryQuerySchema = z
  .object({
    scopeFrom: z.iso.date().optional(),
    scopeTo: z.iso.date().optional(),
    year: z.union([z.number().int().min(1000).max(9999), z.literal('all')]).optional(),
    from: z.iso.date().optional(),
    to: z.iso.date().optional(),
    raceIds: z.array(z.uuid()).max(100).optional(),
    hideActivities: z.boolean().optional(),
    hideManual: z.boolean().optional(),
    hideResults: z.boolean().optional(),
    hideStructured: z.boolean().optional(),
    hidePublished: z.boolean().optional(),
    search: z.string().trim().max(160).optional(),
    type: raceTypeSchema.optional(),
    status: status.optional(),
    minMeters: z.number().nonnegative().optional(),
    maxMeters: z.number().nonnegative().optional(),
    missing: historyMissing.optional(),
    // Preserve a previously selected missing filter when following a coverage link.
    alsoMissing: z.array(historyMissing).max(5).optional(),
    bestOnly: z.boolean().optional(),
    sort: z.enum(['date', 'time', 'distance']).optional(),
    direction: z.enum(['asc', 'desc']).optional(),
    page: z.number().int().min(1).max(100000).optional(),
    limit: z.number().int().min(1).max(50).optional(),
  })
  .strict()
  .refine((q) => !q.from || !q.to || q.from <= q.to, 'Check the date range.')
  .refine(
    (q) => q.minMeters === undefined || q.maxMeters === undefined || q.minMeters <= q.maxMeters,
    'Check the distance range.',
  );
export type RaceHistoryQuery = z.infer<typeof raceHistoryQuerySchema>;
const race = z.object({ id: z.uuid(), date: z.iso.date(), title: z.string() }).strict();
const row = race.extend({
  proposalStatus: z.array(raceProposalHintSchema).optional(),
  type: raceTypeSchema,
  status,
  reviewed: z.boolean(),
  dateConflict: z.literal(true).optional(),
  hasActivity: z.boolean().nullable(),
  hasRoute: z.boolean().nullable(),
  activityId: z.uuid().nullable(),
  provider: z.string().nullable(),
  feedback: raceFeedbackSchema.optional(),
  result: resultSummarySchema.optional(),
  timeSeconds: measurement,
  timeSource: source.nullable(),
  distanceMeters: measurement,
  recordedDistanceMeters: measurement.optional(),
  recording: z
    .object({
      source: z.enum(['watch', 'manual']),
      durationSeconds: measurement,
      distanceMeters: measurement,
      ascentMeters: measurement,
      paceSecondsPerKm: measurement,
    })
    .strict()
    .optional(),
  track: z.enum(['recorded', 'courseCopy', 'missing']).optional(),
  missing: z.array(historyMissing).max(4).optional(),
  ascentMeters: measurement,
  paceSecondsPerKm: measurement,
  edition: raceEditionSchema.nullable(),
  comparable: z.boolean(),
  best: z.boolean(),
  comparison: z.string(),
  editions: z.array(race).max(10),
  suggestions: z.array(race).max(10),
});
export type RaceHistoryRow = z.infer<typeof row>;
const total = z.object({ count: z.number().int().nonnegative(), value: measurement }).strict();
const coverage = z
  .object({ count: z.int().nonnegative(), eligible: z.int().nonnegative() })
  .strict();
const recordingTotals = z
  .object({
    recordings: z.int().nonnegative(),
    durationSeconds: total,
    distanceMeters: total,
    ascentMeters: total,
  })
  .strict();
const raceTotals = z
  .object({
    limitations: limitationCountsSchema.optional(),
    events: z.number(),
    starts: z.number(),
    finished: z.number(),
    dnf: z.number(),
    dns: z.number(),
    unknown: z.number(),
    recorded: recordingTotals
      .optional()
      .describe(
        'Unique non-DNS watch recordings, regardless of displayed time. Null value means no measurement.',
      ),
    manual: recordingTotals.optional(),
    reportedPartialMeters: total.optional(),
    coverage: z
      .object({
        results: coverage,
        activities: coverage.optional(),
        tracks: coverage.optional(),
      })
      .strict()
      .optional(),
    distanceMeters: total,
    ascentMeters: total,
    times: z.object({ official: total, owner: total, watch: total, manual: total }).strict(),
  })
  .strict();
export const raceHistoryResultSchema = z
  .object({
    rows: z.array(row).max(50),
    page: z.number().int().positive(),
    pages: z.number().int().nonnegative(),
    totals: raceTotals,
    seasonTotals: raceTotals,
    proposals: z
      .object({
        linkRaceIds: z.array(z.uuid()).max(50),
        feedback: z.literal(true).optional(),
        results: z.boolean(),
        lessons: z.boolean().optional(),
      })
      .strict()
      .optional(),
    access: z
      .object({
        raceHistory: z.literal(true),
        feedback: z.literal(true).optional(),
        raceResults: z.boolean(),
        structured: z.boolean().optional(),
        published: z.boolean().optional(),
        activities: z.boolean(),
        manual: z.boolean(),
      })
      .strict(),
    ownerPath: z.string().startsWith('/races?history=1'),
    incomplete: z
      .object({
        count: z.int().nonnegative(),
        preview: z.array(race.extend({ missing: z.array(historyMissing).max(3) })).max(5),
      })
      .strict()
      .optional(),
    missingPaths: z
      .object({
        result: z.string().startsWith('/races?history=1').optional(),
        activity: z.string().startsWith('/races?history=1').optional(),
        route: z.string().startsWith('/races?history=1').optional(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type RaceHistoryResult = z.infer<typeof raceHistoryResultSchema>;

export function raceHistoryPath(query: RaceHistoryQuery) {
  const params = new URLSearchParams({ history: '1' });
  for (const [key, value] of Object.entries(query))
    if (value !== undefined) params.set(key, String(value));
  return '/races?' + params.toString();
}
export function raceHistoryFromSearch(search: string): RaceHistoryQuery {
  const params = new URLSearchParams(search);
  params.delete('history');
  const raw: Record<string, unknown> = Object.fromEntries(params);
  for (const key of ['year', 'minMeters', 'maxMeters', 'limit', 'page'])
    if (params.has(key) && !(key === 'year' && raw.year === 'all')) raw[key] = Number(raw[key]);
  if (params.has('alsoMissing'))
    raw.alsoMissing = params.get('alsoMissing')!.split(',').filter(Boolean);
  if (params.has('raceIds')) raw.raceIds = params.get('raceIds')!.split(',').filter(Boolean);
  for (const field of [
    'hideActivities',
    'hideManual',
    'hideResults',
    'hideStructured',
    'hidePublished',
  ])
    if (params.has(field)) raw[field] = raw[field] === 'true';
  if (params.has('bestOnly')) raw.bestOnly = raw.bestOnly === 'true';
  return raceHistoryQuerySchema.parse(raw);
}
