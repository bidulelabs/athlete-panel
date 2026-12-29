import { agentRoleSchema } from './domain';
import { objectiveReportSchema } from './training-outcome';
import { conditionRecordSchema } from './effort-conditions';
import { phaseObjectiveSchema } from './phase-objective';
import { activityComparisonEvidenceSchema } from './activity-comparison';
import { benchmarkSchema } from './benchmark';
import { strengthEvidenceSchema } from './strength-history';
import { comparisonCitationSchema } from './comparison-query';
import { pacingEvidenceSchema } from './race-splits';
import { raceLinkSchema } from './race-matching';
import { z } from 'zod';
import { raceCopyActor, raceEffortProposalActor } from './race-analysis';
import { fileCleanupActor } from './workout-files';
import { appleHealthRestoreActor } from './apple-health';
import {
  coachingDecisionSchema,
  workspaceStateSchema,
  profileSchema,
  planSchema,
  workoutSchema,
  sharedWorkoutSchema,
  noteSchema,
  eventSchema,
  periodSchema,
  racePlanSchema,
  rehearsalSchema,
  raceScenarioSchema,
  raceReviewSchema,
  injurySchema,
  activitySchema,
  healthRecordSchema,
  dateSchema,
  agentConnectionStatusSchema,
  timestampSchema,
} from './domain';
import { onboardingSchema } from './onboarding';
import { applicationVersionSchema } from './application-version';
import { activitySourcesSchema, type ActivitySources } from './activity-sources';
import { garminConnectionSchema } from './garmin-connection';
import { rejectionDiagnosticSchema, scanStateSchema } from './import-recovery';

export const ownerStatusSchema = z.object({
  configured: z.boolean(),
  authenticated: z.boolean(),
  setupRequired: z.boolean().optional(),
});

const change = <K extends string, T extends z.ZodType>(entity: K, schema: T) =>
  z.object({
    entity: z.literal(entity),
    id: z.string(),
    before: schema.nullable(),
    after: schema.nullable(),
    beforeEffectiveDate: dateSchema.nullable().optional(),
    afterEffectiveDate: dateSchema.nullable().optional(),
  });
const changesForWorkout = (workout: typeof workoutSchema) =>
  z.discriminatedUnion('entity', [
    change('profile', profileSchema),
    change('plan', planSchema),
    change('workout', workout),
    change('note', noteSchema),
    change('event', eventSchema),
    change('period', periodSchema),
    change('racePlan', racePlanSchema),
    change('rehearsal', rehearsalSchema),
    change('raceScenario', raceScenarioSchema),
    change('condition', conditionRecordSchema),
    change('objective', phaseObjectiveSchema),
    change('benchmark', benchmarkSchema),
    change('raceLink', raceLinkSchema),
    change('raceReview', raceReviewSchema),
    change('injury', injurySchema),
    change('activity', activitySchema),
    change('health', healthRecordSchema),
    change('objectiveReport', objectiveReportSchema),
  ]);
export const entityChangeSchema = changesForWorkout(workoutSchema);
export const mutationResponseSchema = z.object({
  id: z.uuid(),
  changes: z.array(entityChangeSchema),
});
export const savedCommandsResponseSchema = mutationResponseSchema.extend({
  id: z.uuid().nullable(),
});
export const contextChangeSchema = changesForWorkout(sharedWorkoutSchema);
export type MutationResponse = z.infer<typeof mutationResponseSchema>;
export const pluginCategorySchema = z.enum(['core', 'data-integration', 'insights', 'tools']);
export const pluginInfoSchema = z.object({
  id: z.string(),
  name: z.string(),
  description: z.string(),
  version: z.string(),
  enabled: z.boolean(),
  desiredEnabled: z.boolean(),
  category: pluginCategorySchema.default('tools'),
  sports: z.array(z.string()).default([]),
  activation: z.enum(['deployment', 'live', 'managed']).default('deployment'),
  managed: z
    .object({
      activated: z.boolean(),
      operationId: z.uuid(),
      phase: z.enum([
        'idle',
        'review',
        'queued',
        'migrating',
        'permissions',
        'failed-sql',
        'failed-permissions',
        'failed-validation',
      ]),
      managerAvailable: z.boolean(),
    })
    .optional(),
  stagedEnabled: z.boolean().nullable().default(null),
  required: z.boolean(),
  dependencies: z.array(z.string()),
  pending: z.boolean(),
});
export type PluginInfo = z.infer<typeof pluginInfoSchema>;
export const coverageRowSchema = z.object({
  stream: z.string(),
  from: dateSchema,
  to: dateSchema,
  status: z.string(),
  records: z.number().int().nonnegative(),
  missingDays: z.number().int().nonnegative(),
  unknownMetrics: z.number().int().nonnegative(),
  error: z.string().nullable(),
  scanState: scanStateSchema.optional(),
  lastScannedAt: z.iso.datetime().nullable().optional(),
  rejectedRecords: z.number().int().nonnegative().default(0),
  diagnostics: z.array(rejectionDiagnosticSchema).max(50).default([]),
});
export type CoverageRow = z.infer<typeof coverageRowSchema>;
export const coveragePageSchema = z.object({
  rows: z.array(coverageRowSchema),
  total: z.number().int().nonnegative(),
  offset: z.number().int().nonnegative(),
  limit: z.number().int().positive(),
});
export const garminStatusSchema = garminConnectionSchema.extend({
  keyExpiryDate: dateSchema.nullish(),
  keyGeneration: z.uuid().optional(),
  earliestDate: dateSchema.nullable(),
  accountId: z.string().optional(),
  lastSync: z.iso.datetime().nullable(),
  status: z.string(),
  coverage: z.array(coverageRowSchema),
});
const proposalFields = {
  connectionEnded: z.literal(true).optional(),
  demoSample: z.literal(true).optional(),
  expiresAt: z.iso.datetime().optional(),
  id: z.uuid(),
  status: z.enum(['pending', 'applied', 'rejected', 'expired', 'superseded']),
  title: z.string().optional(),
  replaces: z.array(z.uuid()).max(20).optional(),
  predecessors: z.array(z.uuid()).max(100).optional(),
  supersededBy: z.uuid().optional(),
  decidedAt: z.iso.datetime().optional(),
  digest: z.string(),
  createdAt: z.iso.datetime(),
  undoneAt: z.iso.datetime().optional(),
  summary: z.string(),
  warnings: z.array(
    z.union([z.string(), z.object({ message: z.string().optional() }).passthrough()]),
  ),
};
export const proposalSummarySchema = z.object({
  ...proposalFields,
  affectedCount: z.number().int().nonnegative(),
  dateBounds: z.object({ from: dateSchema.nullable(), to: dateSchema.nullable() }),
});
export type ProposalSummary = z.infer<typeof proposalSummarySchema>;
import { raceImportProjectionSchema } from './race-import';
// One saved entity can represent several decisions. Only the server builds these rows.
export const proposalReviewActionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('change'), changeIndex: z.int().nonnegative() }).strict(),
  z.object({ kind: z.literal('activityLink'), changeIndex: z.int().nonnegative() }).strict(),
  z
    .object({
      kind: z.literal('sportCorrection'),
      changeIndex: z.int().nonnegative(),
      reasonShared: z.boolean(),
      recording: z
        .object({ sport: z.string(), sportSubgroup: z.string().nullable().optional() })
        .strict()
        .optional(),
    })
    .strict(),
]);
export type ProposalReviewAction = z.infer<typeof proposalReviewActionSchema>;
export const proposalDetailsSchema = z.object({
  agentLabel: z.string().optional(),
  reviewActions: z.array(proposalReviewActionSchema).optional(),
  workoutMatches: z.literal(true).optional(),
  raceImport: raceImportProjectionSchema.optional(),
  withheldResultLinks: z
    .object({ before: z.literal(true).optional(), after: z.literal(true).optional() })
    .strict()
    .optional(),
  activityEvidence: activityComparisonEvidenceSchema.optional(),
  strengthEvidence: strengthEvidenceSchema.optional(),
  athleteReported: z
    .literal(true)
    .optional()
    .describe(
      'Required for corrections to recorded strength facts. Only after an explicit athlete report.',
    ),
  splitEvidence: pacingEvidenceSchema.optional(),
  comparisonEvidence: comparisonCitationSchema.optional(),
  coachingDecision: coachingDecisionSchema.optional(),
  ...proposalFields,
  changes: z.array(contextChangeSchema),
});
export type ProposalDetails = z.infer<typeof proposalDetailsSchema>;
const inactiveGrantSummarySchema = z
  .object({
    id: z.uuid(),
    label: z.string(),
    expiresAt: timestampSchema,
    revoked: z.boolean(),
    demoSample: z.literal(true).optional(),
  })
  .strict();
const activeGrantSummarySchema = agentConnectionStatusSchema.shape.grant
  .unwrap()
  .extend({
    role: agentRoleSchema,
    revoked: z.literal(false),
    demoSample: z.literal(true).optional(),
    renewal: z
      .object({ review: z.string(), hours: z.number(), expiresAt: timestampSchema })
      .nullable()
      .optional(),
  })
  .strict();
export const grantSummarySchema = z.union([activeGrantSummarySchema, inactiveGrantSummarySchema]);
export type ActiveGrantSummary = z.infer<typeof activeGrantSummarySchema>;
export type InactiveGrantSummary = z.infer<typeof inactiveGrantSummarySchema>;
export type GrantSummary = z.infer<typeof grantSummarySchema>;
export const pendingRaceQuerySchema = z
  .object({ raceIds: z.array(z.uuid()).min(1).max(50) })
  .strict();
export const inboxQuerySchema = z
  .object({
    section: z.enum(['pending', 'expired', 'superseded', 'past']),
    before: z.uuid().optional(),
    search: z.string().trim().max(120).optional(),
    ids: z.array(z.uuid()).min(1).max(100).optional(),
    raceId: z.uuid().optional(),
    filter: z.enum(['all', 'revisions', 'originals']).optional(),
  })
  .strict();
export type InboxQuery = z.infer<typeof inboxQuerySchema>;
export const rejectProposalsSchema = z
  .object({
    ids: z
      .array(z.uuid().toLowerCase())
      .min(1)
      .max(100)
      .refine((ids) => new Set(ids).size === ids.length, 'Select each proposal once.'),
    idempotencyKey: z.uuid(),
  })
  .strict();
export const agentArchivePageSize = 50;
export const agentArchiveInputSchema = z.object({ before: z.uuid() }).strict();
export const agentArchivePageInfoSchema = z.object({
  remaining: z.number().int().nonnegative(),
  nextBefore: z.uuid().nullable(),
});
export type AgentArchivePageInfo = z.infer<typeof agentArchivePageInfoSchema>;
export const auditEntrySchema = z.object({
  workoutFileChanges: z.array(z.uuid()).optional(),
  id: z.uuid(),
  createdAt: z.iso.datetime(),
  summary: z.string(),
  undoneAt: z.iso.datetime().nullable(),
  undoable: z.boolean().optional(),
  changes: z.array(entityChangeSchema),
});
export type AuditEntry = z.infer<typeof auditEntrySchema>;
export const actorsWithoutUndo: readonly string[] = [
  appleHealthRestoreActor,
  raceCopyActor,
  raceEffortProposalActor,
  fileCleanupActor,
];
export const auditSummarySchema = auditEntrySchema
  .omit({ changes: true, workoutFileChanges: true })
  .extend({
    title: z.string(),
    affectedCount: z.number().int().nonnegative(),
  });
export type AuditSummary = z.infer<typeof auditSummarySchema>;
export const historyPageSize = 50;
export const historyPageSchema = z.object({
  entries: z.array(auditSummarySchema).max(historyPageSize),
  hasMore: z.boolean(),
});
export const jobSummarySchema = z.object({
  id: z.uuid(),
  status: z.string(),
  kind: z.string(),
  progress: z.string(),
  error: z.string().nullable(),
  nextRunAt: z.iso.datetime(),
  attempts: z.number().int().nonnegative(),
});
export type JobSummary = z.infer<typeof jobSummarySchema>;
// Known operational fields are checked; ancillary settings stay available for compatible readers.
export const workerStatusSchema = z
  .object({
    id: z.string().optional(),
    lastSeen: z.iso.datetime().optional(),
    lastSuccess: z.iso.datetime().optional(),
    lastFailure: z.iso.datetime().optional(),
    state: z.enum(['healthy', 'maintenance', 'failed', 'degraded']).optional(),
    schedulerFailures: z.array(z.string()).optional(),
    consecutiveFailures: z.number().int().nonnegative().optional(),
  })
  .passthrough();
export const operationalValuesSchema = z.object({
  worker: workerStatusSchema.nullable().optional(),
  lastBackup: z
    .object({
      completedAt: z.iso.datetime().optional(),
      storage: z.string().optional(),
      verifiedAt: z.iso.datetime().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
  backupAttempt: z
    .object({ state: z.string().optional(), startedAt: z.iso.datetime().optional() })
    .passthrough()
    .nullable()
    .optional(),
  backupSchedule: z
    .object({ nextRunAt: z.iso.datetime().optional() })
    .passthrough()
    .nullable()
    .optional(),
  composition: z.unknown().optional(),
  schema: z
    .array(z.object({ pluginId: z.string(), name: z.string(), appliedAt: z.iso.datetime() }))
    .optional(),
});
export type OperationalValues = z.infer<typeof operationalValuesSchema>;
export const operationalEntrySchema = z
  .object({ key: z.string(), value: z.unknown() })
  .superRefine((entry, ctx) => {
    const parsed = operationalValuesSchema.safeParse({ [entry.key]: entry.value });
    if (!parsed.success)
      for (const issue of parsed.error.issues)
        ctx.addIssue({
          code: 'custom',
          path: ['value', ...issue.path.slice(1)],
          message: issue.message,
        });
  });
function withActivitySources<
  T extends { garmin: { connected: boolean }; activitySources?: ActivitySources },
>(response: T): T & { activitySources: ActivitySources } {
  return {
    ...response,
    activitySources: response.activitySources ?? {
      selected: response.garmin.connected ? ['garmin'] : [],
      appleHealth: null,
    },
  };
}

export const defaultWorkspaceWorkoutScope = 'calendar';
export const workspaceWorkoutScopeSchema = z
  .enum(['calendar', 'plans', 'all'])
  .default(defaultWorkspaceWorkoutScope);
export type WorkspaceWorkoutScope = z.infer<typeof workspaceWorkoutScopeSchema>;
export const workspaceEnvelopeSchema = z.object({
  state: workspaceStateSchema,
  hasWorkouts: z.boolean(),
  onboarding: onboardingSchema.optional(),
  activitySources: activitySourcesSchema.optional(),
  plugins: z.array(pluginInfoSchema),
  garmin: garminStatusSchema,
  proposals: z.array(proposalSummarySchema),
  grants: z.array(grantSummarySchema),
  pendingProposalsPage: agentArchivePageInfoSchema,
  proposalInbox: z
    .object({
      expired: z.number().int().nonnegative(),
      superseded: z.number().int().nonnegative(),
      nextExpiry: z.iso.datetime().nullable(),
    })
    .optional(),
  agentArchives: z.object({
    pastProposals: agentArchivePageInfoSchema,
    inactiveGrants: agentArchivePageInfoSchema,
  }),
  changes: z.array(auditSummarySchema),
  hasOlderChanges: z.boolean().optional(),
  jobs: z.array(jobSummarySchema),
  operational: z.array(operationalEntrySchema).optional(),
  applicationVersion: applicationVersionSchema.optional(),
});
export type WorkspaceEnvelope = z.infer<typeof workspaceEnvelopeSchema>;
export function parseWorkspaceEnvelope(value: unknown) {
  return withActivitySources(workspaceEnvelopeSchema.parse(value));
}
export const onboardingStatusSchema = z.object({
  onboarding: onboardingSchema,
  worker: workerStatusSchema.nullable(),
  garmin: garminConnectionSchema.passthrough(),
  activitySources: activitySourcesSchema.optional(),
});
export function parseOnboardingStatus(value: unknown) {
  return withActivitySources(onboardingStatusSchema.parse(value));
}
const errorSchema = z.object({
  error: z
    .union([z.string(), z.object({ message: z.string(), details: z.unknown().optional() })])
    .optional(),
  message: z.string().optional(),
});
export function responseError(value: unknown, fallback: string): string {
  const parsed = errorSchema.safeParse(value);
  if (!parsed.success) return fallback;
  const error = parsed.data.error;
  const message =
    typeof error === 'string' ? error : (error?.message ?? parsed.data.message ?? fallback);
  const details =
    typeof error === 'object'
      ? z.array(z.object({ message: z.string() })).safeParse(error.details)
      : null;
  return [
    message,
    ...(details?.success ? details.data.slice(0, 3).map((issue) => issue.message) : []),
  ].join(' ');
}

export type CoveragePage = z.infer<typeof coveragePageSchema>;
