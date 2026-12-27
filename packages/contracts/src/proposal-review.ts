import { fuelingReviewSchema, fuelingEvidenceSchema } from './fueling';
import { outcomeSummarySchema } from './training-outcome';
import { outcomeEvidenceSchema } from './outcome-evidence';
import { effortConditionsSchema } from './effort-conditions';
import { objectivePreviewSchema } from './phase-objective';
import { activityComparisonEvidenceSchema } from './activity-comparison';
import { benchmarkPreviewSchema } from './benchmark-read';
import { multisportLoadSchema } from './multisport';
import { weeklyBasisSchema, weeklyEvidenceSchema, weeklyPreviewSchema } from './weekly-review';
import { strengthEvidenceSchema } from './strength-history';
import { comparisonCitationSchema } from './comparison-query';
import { pacingEvidenceSchema } from './race-splits';
import { z } from 'zod';
import {
  validMatchCommands,
  workoutMatchesSchema,
  workoutMatchPreviewSchema,
  workoutChoicesSchema,
} from './workout-matches';
import {
  coachingDecisionSchema,
  submissionCommandList,
  agentScopeSchema,
  dateSchema,
  idSchema,
  planningScopeSchema,
  planningWindowSchema,
  raceLessonSchema,
  sharedInjurySchema,
  terrainLevelSchema,
  sharedWorkoutSchema,
  workspaceStateSchema,
} from './domain';
import {
  attachmentSchema,
  fileTargetSchema,
  libraryFileSchema,
  libraryRevisionSchema,
} from './workout-files';
import { contextChangeSchema, proposalReviewActionSchema } from './responses';

export const PROPOSAL_LIFETIME_MS = 7 * 24 * 60 * 60 * 1000;
export const proposalExpiresAt = (createdAt: Date | string) =>
  new Date(new Date(createdAt).getTime() + PROPOSAL_LIFETIME_MS).toISOString();
const raceCourseBaselineSchema = z
  .object({ eventId: idSchema, courseDigest: z.string().length(64) })
  .strict();
export type RaceCourseBaseline = z.infer<typeof raceCourseBaselineSchema>;
const courseIdAndEstimateBaselineSchema = z
  .object({
    eventId: idSchema,
    courseId: z.string().nullable(),
    courseEstimate: z
      .object({ seconds: z.number(), lowSeconds: z.number(), highSeconds: z.number() })
      .nullable(),
  })
  .strict();
const contextSnapshotSchema = workspaceStateSchema.extend({
  workoutWindow: planningWindowSchema.optional(),
  accessDigest: z.string().length(64).optional(),
  coachingHistoryDigest: z.string().length(64).optional(),
  injuries: z.array(sharedInjurySchema),
  workouts: z.array(sharedWorkoutSchema),
  raceLessons: z.array(raceLessonSchema).optional(),
  raceCourseBaselines: z
    .array(z.union([raceCourseBaselineSchema, courseIdAndEstimateBaselineSchema]))
    .optional(),
});
export const proposalRequirementsSchema = z
  .object({
    zwiftWorkoutIds: z
      .array(z.uuid())
      .min(1)
      .max(1500)
      .refine((ids) => new Set(ids).size === ids.length, 'Mark each workout once.'),
  })
  .strict();
export type ProposalRequirements = z.infer<typeof proposalRequirementsSchema>;
const uploadName = z
  .string()
  .min(1)
  .max(255)
  .refine((name) => !/[\p{Cc}/\\]/u.test(name), 'Use a filename without a path.');
const cleanupIds = z
  .array(z.uuid())
  .min(1)
  .max(24)
  .refine((ids) => new Set(ids).size === ids.length, 'Choose each file once.');
const replace = { replacesFileId: z.uuid().optional() };
export const proposedAttachmentSchema = z.union([
  fileTargetSchema.extend({ fileId: z.uuid(), remove: z.literal(true) }),
  fileTargetSchema.extend({ fileId: z.uuid(), ...replace }),
  fileTargetSchema.extend({ upload: uploadName, ...replace }),
]);
// At most two existing originals per link, plus standalone cleanup.
const libraryRevisions = z
  .array(libraryRevisionSchema)
  .min(1)
  .max(224)
  .refine(
    (refs) => new Set(refs.map((ref) => ref.id)).size === refs.length,
    'List each library file once.',
  );
const proposalFilesSchema = z
  .object({
    links: z
      .array(
        fileTargetSchema.extend({
          fileId: z.uuid(),
          remove: z.literal(true).optional(),
          ...replace,
        }),
      )
      .max(100),
    libraryRevisions: libraryRevisions.optional(),
    deleteUnusedFileIds: cleanupIds.optional(),
    uploads: z
      .array(
        libraryFileSchema
          .pick({ id: true, name: true, type: true, size: true })
          .extend({ digest: z.string().length(64) }),
      )
      .max(10),
  })
  .strict();
export type ProposalFiles = z.infer<typeof proposalFilesSchema>;
export const proposalSubmissionSchema = z
  .object({
    retryRejected: z.uuid().optional(),
    coachingDecision: coachingDecisionSchema.optional(),
    commands: submissionCommandList,
    workoutMatches: workoutMatchesSchema.optional(),
    libraryRevisions: libraryRevisions.optional(),
    deleteUnusedFileIds: cleanupIds.optional(),
    attachments: z.array(proposedAttachmentSchema).min(1).max(100).optional(),
    summary: z.string().min(1).max(500),
    title: z.string().trim().min(1).max(100).optional(),
    replaces: z
      .array(z.uuid().toLowerCase())
      .min(1)
      .max(20)
      .refine((ids) => new Set(ids).size === ids.length, 'List each predecessor once.')
      .optional(),
    contextDigest: z.string().length(64),
    idempotencyKey: z.uuid(),
    activityEvidence: activityComparisonEvidenceSchema.optional(),
    strengthEvidence: strengthEvidenceSchema.optional(),
    weeklyEvidence: weeklyEvidenceSchema.optional(),
    fuelingEvidence: fuelingEvidenceSchema.optional(),
    outcomeEvidence: outcomeEvidenceSchema.optional(),
    athleteReported: z
      .literal(true)
      .optional()
      .describe(
        'Required for corrections to recorded strength facts. Only after an explicit athlete report.',
      ),
    splitEvidence: pacingEvidenceSchema.optional(),
    comparisonEvidence: comparisonCitationSchema.optional(),
    requirements: proposalRequirementsSchema.optional(),
  })
  .strict()
  .refine(
    (b) =>
      b.workoutMatches
        ? validMatchCommands(b.commands, b.workoutMatches) &&
          Object.keys(b).every((key) =>
            [
              'commands',
              'workoutMatches',
              'summary',
              'title',
              'replaces',
              'contextDigest',
              'idempotencyKey',
            ].includes(key),
          )
        : b.commands.length > 0 || !!b.deleteUnusedFileIds?.length,
    'Supply commands or a file cleanup. Garmin matches can accompany sport corrections and separate planned workout updates only.',
  );
const legacyContext = z.object({ scope: agentScopeSchema, digest: z.string().length(64) }).strict();
export const proposalContextSchema = z.union([
  z
    .object({
      reviewActions: z.array(proposalReviewActionSchema).optional(),
      coachingDecisionDigest: z.string().length(64).optional(),
      workoutFiles: proposalFilesSchema.optional(),
      version: z.literal(4),
      athleteReported: z.literal(true).optional(),
      scope: z.union([planningScopeSchema, agentScopeSchema]),
      digest: z.string().length(64),
      snapshot: contextSnapshotSchema,
      requirements: proposalRequirementsSchema,
    })
    .strict(),
  z
    .object({
      reviewActions: z.array(proposalReviewActionSchema).optional(),
      coachingDecisionDigest: z.string().length(64).optional(),
      workoutFiles: proposalFilesSchema.optional(),
      version: z.literal(3),
      workoutMatches: workoutMatchesSchema.optional(),
      activityEvidence: activityComparisonEvidenceSchema.optional(),
      strengthEvidence: strengthEvidenceSchema.optional(),
      weeklyEvidence: weeklyEvidenceSchema.optional(),
      fuelingEvidence: fuelingEvidenceSchema.optional(),
      outcomeEvidence: outcomeEvidenceSchema.optional(),
      athleteReported: z
        .literal(true)
        .optional()
        .describe(
          'Required for corrections to recorded strength facts. Only after an explicit athlete report.',
        ),
      splitEvidence: pacingEvidenceSchema.optional(),
      comparisonEvidence: comparisonCitationSchema.optional(),
      scope: planningScopeSchema,
      digest: z.string().length(64),
      snapshot: contextSnapshotSchema,
    })
    .strict()
    .refine(
      (c) =>
        !c.workoutMatches ||
        Object.keys(c).every((key) =>
          ['version', 'workoutMatches', 'reviewActions', 'scope', 'snapshot', 'digest'].includes(
            key,
          ),
        ),
      'Unexpected evidence on a workout match request.',
    ),
  legacyContext.extend({ version: z.literal(2), snapshot: contextSnapshotSchema }).strict(),
  legacyContext,
]);
export const proposalReviewInputSchema = z
  .object({ id: z.uuid(), digest: z.string().length(64) })
  .strict();
export const proposalReviewRequestSchema = proposalReviewInputSchema
  .extend({
    workoutChoices: workoutChoicesSchema.optional(),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]).optional(),
  })
  .strict();
export const proposalApplyInputSchema = proposalReviewInputSchema
  .extend({
    idempotencyKey: z.uuid(),
    confirmedFileDeletes: cleanupIds.optional(),
    confirmedWorkoutFiles: z.literal(true).optional(),
    confirmedComparison: z.literal(true).optional(),
    confirmedSplitEvidence: z.literal(true).optional(),
    confirmedPastRace: z.literal(true).optional(),
    confirmedConditions: z.literal(true).optional(),
    confirmedFueling: z.literal(true).optional(),
    confirmedRaceFeedback: z.literal(true).optional(),
    confirmedRaceResult: z.literal(true).optional(),
    confirmedInjuryDeletes: z.array(idSchema).optional(),
    workoutChoices: workoutChoicesSchema.optional(),
    workoutReviewProof: z.string().max(512).optional(),
    reviewedContextDigest: z.string().length(64).optional(),
  })
  .strict();
const raceScenarioCellSchema = z.object({
  main: z.string(),
  late: z.boolean().optional(),
  notes: z.array(z.object({ text: z.string(), late: z.boolean().optional() })).optional(),
});
export const raceScenarioOutcomeSchema = z.object({
  scenarioId: idSchema,
  eventId: idSchema,
  raceTitle: z.string(),
  raceDate: dateSchema,
  name: z.string(),
  planAssumption: z.string(),
  assumption: z.string(),
  weatherSource: z.string().nullable(),
  rows: z.array(
    z.object({
      label: z.string(),
      plan: raceScenarioCellSchema,
      draft: raceScenarioCellSchema,
    }),
  ),
  reasons: z.array(z.string()),
  notices: z.array(
    z.object({
      kind: z.enum(['missed-cutoffs', 'carry-over-capacity']),
      title: z.string(),
      body: z.string(),
    }),
  ),
  outdatedReasons: z.array(z.string()),
});
export type RaceScenarioOutcome = z.infer<typeof raceScenarioOutcomeSchema>;
const finishEstimateSchema = z
  .object({ seconds: z.number(), lowSeconds: z.number(), highSeconds: z.number() })
  .strict();
export const raceEffortOutcomeSchema = z
  .object({
    eventId: idSchema,
    raceTitle: z.string(),
    raceDate: dateSchema,
    efforts: z.array(
      z
        .object({
          action: z.enum(['add', 'remove']),
          title: z.string(),
          activityTitle: z.string().nullable(),
          date: dateSchema.nullable(),
          distanceMeters: z.number(),
          ascentMeters: z.number().nullable(),
          movingSeconds: z.number().nullable(),
          terrain: terrainLevelSchema,
        })
        .strict(),
    ),
    estimateBefore: finishEstimateSchema.nullable(),
    estimateAfter: finishEstimateSchema.nullable(),
    estimateReason: z.string().nullable(),
  })
  .strict();
export type RaceEffortOutcome = z.infer<typeof raceEffortOutcomeSchema>;
const metricTotalSchema = z.object({
  value: z.number().nullable(),
  knownCount: z.number().int().nonnegative(),
  missingCount: z.number().int().nonnegative(),
});
const plannedVolumeSchema = z.object({
  sessions: z.number().int().nonnegative(),
  durationSeconds: metricTotalSchema,
  distanceMeters: z.object({
    cycling: metricTotalSchema,
    running: metricTotalSchema,
    other: metricTotalSchema,
  }),
});
export const plannedLoadSchema = z.object({
  weekStartsOn: z.union([z.literal(0), z.literal(1)]).optional(),
  weeks: z.array(
    z.object({
      weekStart: dateSchema,
      now: plannedVolumeSchema,
      afterProposal: plannedVolumeSchema,
    }),
  ),
  movedOutWorkouts: z.array(z.object({ workoutId: idSchema, date: dateSchema })),
});
export type PlannedLoad = z.infer<typeof plannedLoadSchema>;
import { sourceActivitySchema } from './past-races';
export const proposalReviewSchema = z.object({
  workoutMatches: workoutMatchPreviewSchema.optional(),
  pastRaceEvidence: z
    .object({ reasons: z.array(z.string()), recordings: z.array(sourceActivitySchema).nullable() })
    .strict()
    .optional(),
  id: z.uuid(),
  expiresAt: z.iso.datetime(),
  applicability: z.enum([
    'ready',
    'review-required',
    'conflict',
    'expired',
    'revoked',
    'unavailable',
    'replacement-required',
  ]),
  currentContextDigest: z.string().length(64).nullable(),
  contextChanges: z.array(contextChangeSchema),
  plannedLoad: plannedLoadSchema.optional(),
  weeklyBasis: weeklyBasisSchema.optional(),
  fueling: fuelingReviewSchema.optional(),
  sportImpact: z
    .object({
      from: dateSchema,
      to: dateSchema,
      evidence: multisportLoadSchema,
      sports: weeklyPreviewSchema.shape.sports,
    })
    .optional(),
  outcome: outcomeSummarySchema.optional(),
  readyForZwift: z.array(z.uuid()).optional(),
  fileDeletes: z
    .array(libraryFileSchema.extend({ remainingUses: z.number().int().nonnegative() }))
    .optional(),
  attachments: z
    .array(
      attachmentSchema.extend({
        source: z.enum(['upload', 'library']),
        previous: libraryFileSchema.optional(),
        remove: z.literal(true).optional(),
        workoutTitle: z.string(),
        workoutDate: dateSchema.nullable(),
        exerciseNumber: z.number().int().positive().nullable(),
      }),
    )
    .optional(),
  conditions: effortConditionsSchema.optional(),
  objective: objectivePreviewSchema.optional(),
  benchmark: benchmarkPreviewSchema.optional(),
  resultWatchSeconds: z.number().nullable().optional(),
  garminRetrievals: z
    .array(
      z
        .object({ raceId: z.uuid(), action: z.enum(['cached', 'download', 'attempt', 'enrich']) })
        .strict(),
    )
    .optional(),
  unmatchedRaces: z
    .array(z.object({ title: z.string(), date: dateSchema, reason: z.string() }))
    .optional(),
  coachingHistoryChanged: z.boolean().optional(),
  changedLessonRaces: z.array(z.object({ eventId: z.string(), raceTitle: z.string() })).optional(),
  raceScenarioOutcomes: z.array(raceScenarioOutcomeSchema).optional(),
  raceEffortOutcomes: z.array(raceEffortOutcomeSchema).optional(),
  conflicts: z.array(z.object({ code: z.string(), message: z.string(), status: z.number().int() })),
});
export type ProposalReview = z.infer<typeof proposalReviewSchema>;
