import { pairingRoleSchema, rolePreviewSchema, roleConfirmationSchema } from './agent-roles';
import { fuelingQuerySchema, fuelingReviewSchema } from './fueling';
import { outcomeEvidenceSchema, outcomeQuerySchema } from './outcome-evidence';
import { trainingOutcomeSchema } from './training-outcome';
import {
  conditionContrastSchema,
  conditionTargetSchema,
  conditionSaveSchema,
  ownerConditionsSchema,
} from './effort-conditions';
import { objectiveQuerySchema, objectivePageSchema } from './phase-objective';
import { benchmarkQuerySchema } from './benchmark';
import { benchmarkPageSchema } from './benchmark-read';
import {
  raceImportInspectSchema,
  raceImportPreviewSchema,
  raceImportApplySchema,
  raceImportProjectionSchema,
  raceImportSavedSchema,
} from './race-import';
import {
  raceSelectionForMatches,
  raceMatchesSchema,
  saveMatchesSchema,
  matchesSavedSchema,
} from './race-matching';
import { raceRecordingSchema, recordingTracesSchema } from './race-recording';
import {
  pastRaceQuerySchema,
  pastRaceResponseSchema,
  createPastRaceSchema,
  savedPastRaceSchema,
  sourceActivitySchema,
} from './past-races';
import { ownerPendingRaceSchema } from './race-proposals';
import { multisportLoadSchema, multisportQuerySchema } from './multisport';
import { strengthHistoryQuerySchema, strengthHistoryResultSchema } from './strength-history';
import { raceComparisonQuerySchema } from './comparison-query';
import {
  raceComparisonResultSchema,
  comparisonOptionsQuerySchema,
  comparisonOptionsSchema,
} from './race-comparison';
import { raceHistoryQuerySchema, raceHistoryResultSchema } from './race-history';
import {
  proposalApplyInputSchema,
  proposalReviewRequestSchema,
  proposalReviewSchema,
} from './proposal-review';
import { fileOperations, fileEditSchema } from './workout-files';
import { z } from 'zod';
import {
  corosProfileSuggestionSchema,
  corosRegionSchema,
  corosStatusSchema,
  corosWorkoutSyncSchema,
} from './coros';
import {
  trainerRideSchema,
  trainerMatchSchema,
  rideSourcesInput,
  rideLinkNotice,
  rideSourcesOutput,
  rideSourceDecision,
  trainerCandidatesSchema,
  trainerCardioSchema,
} from './trainer';
import {
  activityComparisonOptionsQuerySchema,
  activityComparisonOptionsSchema,
  activityComparisonQuerySchema,
  activityComparisonRequestSchema,
  activityComparisonResultSchema,
} from './activity-comparison';
import { activityTrackSchema } from './activity-track';
import { importScopeSchema, importStreamSchema } from './import-recovery';
import {
  decisionVisibilitySchema,
  coachingHistoryRowSchema,
  commandsSchema,
  completionInputSchema,
  activitySchema,
  workoutSchema,
  dateSchema,
  revisionSchema,
  sportSchema,
  changeWorkoutDatesSchema,
  renewConnectionSchema,
  agentConnectionIdSchema,
  agentConnectionStatusSchema,
} from './domain';
import { validSportSelection } from './sports';
import { onboardingActionSchema, onboardingSchema } from './onboarding';
import { activitySourceChoiceSchema, chooseActivitySourceInputSchema } from './activity-sources';
import {
  chartsSummaryInputSchema,
  chartsSummarySchema,
  chartsYearRecapInputSchema,
  chartsYearRecapSchema,
} from './charts';
import { cyclingPowerSummaryInputSchema, cyclingPowerSummarySchema } from './cycling-power';
import {
  appleHealthStatusSchema,
  appleHeartReviewSchema,
  heartReviewStamp,
  appleHeartRateZonesSchema,
  appleRecordingSourceSchema,
} from './apple-health';
import { igpsportAccountSchema, igpsportPasswordSchema, igpsportStatusSchema } from './igpsport';
import {
  raceFileLimit,
  raceAnalysisSchema,
  raceSelectionSchema,
  courseWaypointsSchema,
  raceSettingsInputSchema,
  raceReferenceUpdateSchema,
  raceReferenceRemoveSchema,
  raceMutationResultSchema,
  raceAssetSchema,
  raceReviewStartSchema,
  racePastEffortsToCopySchema,
  raceCopyFromSchema,
  raceCopyFromResultSchema,
  raceCopyFromUndoSchema,
} from './race-analysis';
import { cyclingPacingSchema, cyclingPacingSettingsSchema } from './cycling-pacing';
import { raceWeatherOverviewSchema, raceWeatherSaveSchema } from './race-weather';
import { racePowerReviewRequestSchema, racePowerReviewSchema } from './race-power-review';
import {
  mutationResponseSchema,
  savedCommandsResponseSchema,
  coveragePageSchema,
  grantSummarySchema,
  proposalSummarySchema,
  inboxQuerySchema,
  pendingRaceQuerySchema,
  rejectProposalsSchema,
  proposalDetailsSchema,
  proposalReviewActionSchema,
  contextChangeSchema,
  agentArchiveInputSchema,
  agentArchivePageInfoSchema,
  agentArchivePageSize,
  auditEntrySchema,
  historyPageSchema,
} from './responses';
const id = z.object({ id: z.uuid() });
const proposalListPage = agentArchivePageInfoSchema.extend({
  items: z.array(proposalSummarySchema).max(agentArchivePageSize),
});
const undo = id.extend({ idempotencyKey: z.uuid() }).strict();
const ok = z.object({ ok: z.boolean() });
const operation = <I extends z.ZodType, O extends z.ZodType>(input: I, output: O) => ({
  input,
  output,
});
export const operationContracts = {
  host: {
    plugins: operation(
      z
        .object({ id: z.string(), enabled: z.boolean(), expectedOperationId: z.uuid().optional() })
        .strict(),
      z.object({ pending: z.boolean(), message: z.string() }),
    ),
  },
  athlete: {
    onboarding: operation(onboardingActionSchema, onboardingSchema),
    'choose-activity-source': operation(
      chooseActivitySourceInputSchema,
      activitySourceChoiceSchema,
    ),
  },
  training: {
    ...fileOperations,
    'training-outcome': { ...operation(outcomeQuerySchema, trainingOutcomeSchema), readOnly: true },
    objectives: { ...operation(objectiveQuerySchema, objectivePageSchema), readOnly: true },
    benchmarks: { ...operation(benchmarkQuerySchema, benchmarkPageSchema), readOnly: true },
    'multisport-load': {
      ...operation(multisportQuerySchema, multisportLoadSchema),
      readOnly: true,
    },
    'strength-history': {
      ...operation(strengthHistoryQuerySchema, strengthHistoryResultSchema),
      readOnly: true,
    },
    mutate: operation(
      z
        .object({
          commands: commandsSchema,
          outcomeEvidence: outcomeEvidenceSchema.optional(),
          idempotencyKey: z.uuid(),
          fileEdits: z.array(fileEditSchema).max(500).optional(),
        })
        .strict(),
      savedCommandsResponseSchema,
    ),
    undo: operation(undo, mutationResponseSchema),
    'history-details': { ...operation(id.strict(), auditEntrySchema), readOnly: true },
    'history-page': {
      ...operation(z.object({ before: z.uuid() }).strict(), historyPageSchema),
      readOnly: true,
    },
    'link-candidates': {
      ...operation(
        activitySchema.pick({
          sport: true,
          sportSubgroup: true,
          sportResolution: true,
          localDate: true,
        }),
        z.array(
          z.object({
            id: workoutSchema.shape.id,
            revision: workoutSchema.shape.revision,
            title: workoutSchema.shape.title,
            sport: workoutSchema.shape.sport,
            sportSubgroup: workoutSchema.shape.sportSubgroup,
            date: dateSchema,
            durationSeconds: workoutSchema.shape.durationSeconds,
            distanceMeters: workoutSchema.shape.distanceMeters,
            completion: z
              .object({
                durationSeconds: workoutSchema.shape.durationSeconds,
                distanceMeters: workoutSchema.shape.distanceMeters,
                elevationGainMeters: completionInputSchema.shape.elevationGainMeters,
              })
              .nullable(),
          }),
        ),
      ),
      readOnly: true,
    },
  },
  garmin: {
    configure: operation(
      z
        .object({
          key: z.string().trim().min(8).max(4096),
          keyExpiryDate: dateSchema.nullish(),
          earliestDate: dateSchema.optional(),
          idempotencyKey: z.uuid().optional(),
        })
        .strict(),
      z.object({ connected: z.boolean() }),
    ),
    'set-key-expiry': operation(
      z.object({ keyGeneration: z.uuid(), keyExpiryDate: dateSchema.nullable() }).strict(),
      z.object({ keyExpiryDate: dateSchema.nullable() }),
    ),
    sync: operation(
      z
        .object({
          mode: z.enum(['recent', 'full']).default('recent'),
          from: dateSchema.nullable().optional(),
          to: dateSchema.optional(),
          stream: importStreamSchema.optional(),
          scope: importScopeSchema.optional(),
        })
        .strict(),
      z.object({ id: z.uuid(), status: z.string() }),
    ),
    pause: operation(z.object({ paused: z.boolean() }).strict(), z.object({ paused: z.boolean() })),
    disconnect: operation(z.object({}).optional(), z.object({ connected: z.boolean() })),
    coverage: {
      ...operation(
        z
          .object({
            filter: z
              .enum(['all', 'failed', 'unavailable', 'rejected', 'unscanned'])
              .default('all'),
            offset: z.number().int().min(0).max(1000000).default(0),
          })
          .strict(),
        coveragePageSchema,
      ),
      readOnly: true,
    },
  },
  'apple-health': {
    status: { ...operation(z.object({}).strict(), appleHealthStatusSchema), readOnly: true },
    'heart-review': {
      ...operation(z.object({ activityId: z.uuid() }).strict(), appleHeartReviewSchema),
      readOnly: true,
    },
    'decide-heart-review': operation(
      z
        .object({
          activityId: z.uuid(),
          stamp: heartReviewStamp,
          decision: z.enum(['use', 'withdraw']),
        })
        .strict(),
      appleHeartReviewSchema,
    ),
    'heart-rate-zones': {
      ...operation(z.object({ activityId: z.uuid() }).strict(), appleHeartRateZonesSchema),
      readOnly: true,
    },
    'issue-token': operation(
      z.object({}).strict(),
      z.object({ token: z.string().length(43), status: appleHealthStatusSchema }),
    ),
    disconnect: operation(z.object({}).strict(), appleHealthStatusSchema),
    'set-source': operation(
      z.object({ name: appleRecordingSourceSchema, excluded: z.boolean() }).strict(),
      appleHealthStatusSchema,
    ),
  },
  coros: {
    status: { ...operation(z.object({}).strict(), corosStatusSchema), readOnly: true },
    configure: operation(
      z
        .object({
          email: z.email().max(320),
          password: z.string().min(1).max(256),
          region: corosRegionSchema,
          earliestDate: dateSchema.optional(),
        })
        .strict(),
      corosStatusSchema,
    ),
    sync: operation(
      z
        .object({
          mode: z.enum(['recent', 'history']).default('recent'),
          from: dateSchema.optional(),
          to: dateSchema.optional(),
        })
        .strict(),
      corosStatusSchema,
    ),
    pause: operation(z.object({ paused: z.boolean() }).strict(), corosStatusSchema),
    disconnect: operation(z.object({}).strict(), corosStatusSchema),
    'sleep-authorize': operation(z.object({}).strict(), z.object({ url: z.url() })),
    'sleep-disconnect': operation(z.object({}).strict(), corosStatusSchema),
    'workout-sync': {
      ...operation(z.object({}).strict(), corosWorkoutSyncSchema),
      readOnly: true,
    },
    'push-workouts': operation(z.object({}).strict(), corosWorkoutSyncSchema),
    'workout-settings': operation(
      z.object({ enabled: z.boolean() }).strict(),
      corosWorkoutSyncSchema,
    ),
    'profile-suggestion': {
      ...operation(z.object({}).strict(), corosProfileSuggestionSchema),
      readOnly: true,
    },
    'apply-profile': operation(z.object({}).strict(), corosProfileSuggestionSchema),
  },
  igpsport: {
    status: { ...operation(z.object({}).strict(), igpsportStatusSchema), readOnly: true },
    connect: operation(
      z
        .object({
          account: igpsportAccountSchema,
          password: igpsportPasswordSchema,
          // The account route issues no refresh token, so connecting always keeps the
          // password at rest. The owner states that acceptance on every connect.
          allowStoredPassword: z.boolean(),
        })
        .strict(),
      igpsportStatusSchema,
    ),
    sync: operation(z.object({}).strict(), z.object({ id: z.uuid(), status: z.string() })),
    pause: operation(z.object({ paused: z.boolean() }).strict(), z.object({ paused: z.boolean() })),
    disconnect: operation(z.object({}).strict(), igpsportStatusSchema),
  },
  'activity-records': {
    'save-ride': operation(
      trainerRideSchema,
      id.extend({ link: z.enum(['linked', 'independent', 'conflict']) }),
    ),
    'ride-matches': {
      ...operation(
        z.object({ from: dateSchema, to: dateSchema }).strict(),
        trainerCandidatesSchema,
      ),
      readOnly: true,
    },
    'ride-link-notices': {
      ...operation(z.object({}).strict(), z.array(rideLinkNotice)),
      readOnly: true,
    },
    'dismiss-ride-link': operation(
      z.object({ noticeId: z.uuid(), idempotencyKey: z.uuid() }).strict(),
      ok,
    ),
    'ride-sources': { ...operation(rideSourcesInput, rideSourcesOutput), readOnly: true },
    'change-ride-sources': operation(rideSourceDecision, ok),
    'resolve-ride': operation(trainerMatchSchema, ok),
    'ride-cardio': { ...operation(id.strict(), trainerCardioSchema), readOnly: true },
    'condition-contrast': {
      ...operation(activityComparisonQuerySchema, conditionContrastSchema.nullable()),
      readOnly: true,
    },
    'effort-conditions': {
      ...operation(conditionTargetSchema, ownerConditionsSchema),
      readOnly: true,
    },
    'save-conditions': operation(conditionSaveSchema, z.object({ id: z.uuid() })),
    'activity-comparison-options': {
      ...operation(activityComparisonOptionsQuerySchema, activityComparisonOptionsSchema),
      readOnly: true,
    },
    'activity-comparison': {
      ...operation(activityComparisonRequestSchema, activityComparisonResultSchema),
      readOnly: true,
    },
    'activity-track': { ...operation(id.strict(), activityTrackSchema.nullable()), readOnly: true },
    'set-sport': operation(
      id
        .extend({
          expectedRevision: revisionSchema,
          selection: z
            .object({ sport: sportSchema, sportSubgroup: sportSchema.nullable() })
            .strict()
            .refine(validSportSelection, 'Choose a sport and a subgroup that belongs to it.')
            .nullable(),
          confirmUnlink: id.extend({ expectedRevision: revisionSchema }).strict().optional(),
          idempotencyKey: z.uuid(),
        })
        .strict(),
      z.object({ revision: revisionSchema }),
    ),
    'download-gpx': {
      ...operation(
        id.strict(),
        z.object({ filename: z.string().max(120), gpx: z.string().max(raceFileLimit) }),
      ),
      readOnly: true,
    },
  },
  'agent-bridge': {
    'outcome-decisions': {
      ...operation(outcomeEvidenceSchema, trainingOutcomeSchema.shape.priorDecisions.unwrap()),
      readOnly: true,
    },
    'coaching-history': {
      ...operation(z.object({}).strict(), z.array(coachingHistoryRowSchema)),
      readOnly: true,
    },
    'decision-visibility': operation(decisionVisibilitySchema, ok),
    details: { ...operation(id, proposalDetailsSchema), readOnly: true },
    'import-inspect': {
      ...operation(raceImportInspectSchema, raceImportProjectionSchema),
      readOnly: true,
    },
    'import-preview': {
      ...operation(raceImportPreviewSchema, raceImportProjectionSchema),
      readOnly: true,
    },
    'import-apply': operation(raceImportApplySchema, raceImportSavedSchema),
    'inactive-grants': {
      ...operation(
        agentArchiveInputSchema,
        agentArchivePageInfoSchema.extend({
          items: z.array(grantSummarySchema).max(agentArchivePageSize),
        }),
      ),
      readOnly: true,
    },
    'pending-proposals': {
      ...operation(agentArchiveInputSchema, proposalListPage),
      readOnly: true,
    },
    'past-proposals': {
      ...operation(agentArchiveInputSchema, proposalListPage),
      readOnly: true,
    },
    revoke: operation(id, ok),
    renew: operation(renewConnectionSchema, ok),
    'workout-dates': operation(changeWorkoutDatesSchema, ok),
    reject: operation(id, ok),
    'reject-proposals': operation(rejectProposalsSchema, ok),
    'pending-races': {
      ...operation(pendingRaceQuerySchema, z.array(ownerPendingRaceSchema)),
      readOnly: true,
    },
    'proposal-inbox': { ...operation(inboxQuerySchema, proposalListPage), readOnly: true },
    undo: operation(undo, mutationResponseSchema),
    review: { ...operation(proposalReviewRequestSchema, proposalReviewSchema), readOnly: true },
    apply: operation(
      proposalApplyInputSchema,
      mutationResponseSchema.extend({
        proposalId: z.uuid(),
        changes: z.array(contextChangeSchema),
        reviewActions: z.array(proposalReviewActionSchema).optional(),
      }),
    ),
    connection: {
      ...operation(agentConnectionIdSchema, agentConnectionStatusSchema),
      readOnly: true,
    },
    'preview-role': { ...operation(pairingRoleSchema, rolePreviewSchema), readOnly: true },
    'approve-connection': operation(roleConfirmationSchema, agentConnectionStatusSchema),
    'deny-connection': operation(agentConnectionIdSchema, agentConnectionStatusSchema),
  },
  charts: {
    summary: { ...operation(chartsSummaryInputSchema, chartsSummarySchema), readOnly: true },
    'year-recap': {
      ...operation(chartsYearRecapInputSchema, chartsYearRecapSchema),
      readOnly: true,
    },
  },
  'cycling-power': {
    summary: {
      ...operation(cyclingPowerSummaryInputSchema, cyclingPowerSummarySchema),
      readOnly: true,
    },
  },
  'race-analysis': {
    'fueling-review': { ...operation(fuelingQuerySchema, fuelingReviewSchema), readOnly: true },
    'past-races': { ...operation(pastRaceQuerySchema, pastRaceResponseSchema), readOnly: true },
    'past-race-activity': {
      ...operation(z.object({ id: z.uuid() }).strict(), sourceActivitySchema),
      readOnly: true,
    },
    'create-past-race': operation(createPastRaceSchema, savedPastRaceSchema),
    'race-comparison': {
      ...operation(raceComparisonQuerySchema, raceComparisonResultSchema),
      readOnly: true,
    },
    'race-comparison-options': {
      ...operation(comparisonOptionsQuerySchema, comparisonOptionsSchema),
      readOnly: true,
    },
    'race-history': {
      ...operation(raceHistoryQuerySchema, raceHistoryResultSchema),
      readOnly: true,
    },
    'recording-traces': {
      ...operation(raceSelectionSchema, recordingTracesSchema),
      readOnly: true,
    },
    'race-recording': {
      ...operation(raceSelectionSchema, raceRecordingSchema),
      readOnly: true,
    },
    'recorded-route': {
      ...operation(raceSelectionSchema, raceAssetSchema.nullable()),
      readOnly: true,
    },
    'match-candidates': {
      ...operation(raceSelectionForMatches, raceMatchesSchema),
      readOnly: true,
    },
    'save-matches': operation(saveMatchesSchema, matchesSavedSchema),
    analysis: { ...operation(raceSelectionSchema, raceAnalysisSchema), readOnly: true },
    'course-waypoints': {
      ...operation(raceSelectionSchema, courseWaypointsSchema),
      readOnly: true,
    },
    settings: operation(raceSettingsInputSchema, raceMutationResultSchema),
    'reference-update': operation(raceReferenceUpdateSchema, raceMutationResultSchema),
    'reference-remove': operation(raceReferenceRemoveSchema, raceMutationResultSchema),
    'review-start': operation(raceReviewStartSchema, savedCommandsResponseSchema),
    'past-efforts-to-copy': {
      ...operation(raceSelectionSchema, racePastEffortsToCopySchema),
      readOnly: true,
    },
    'copy-from-race': operation(raceCopyFromSchema, raceCopyFromResultSchema),
    'copy-from-race-undo': operation(raceCopyFromUndoSchema, raceMutationResultSchema),
    pacing: { ...operation(raceSelectionSchema, cyclingPacingSchema), readOnly: true },
    'pacing-settings': operation(cyclingPacingSettingsSchema, raceMutationResultSchema),
    'race-weather': operation(raceWeatherSaveSchema, raceMutationResultSchema),
    'weather-overview': {
      ...operation(raceSelectionSchema, raceWeatherOverviewSchema),
      readOnly: true,
    },
    'power-review': {
      ...operation(racePowerReviewRequestSchema, racePowerReviewSchema),
      readOnly: true,
    },
  },
} as const;
type Contracts = typeof operationContracts;
type Contract<P extends string, O extends string> = P extends keyof Contracts
  ? O extends keyof Contracts[P]
    ? Contracts[P][O]
    : never
  : never;
export type OperationInput<P extends string, O extends string> = P extends keyof Contracts
  ? Contract<P, O> extends { input: infer S extends z.ZodType }
    ? z.input<S>
    : never
  : unknown;
export type OperationOutput<P extends string, O extends string> = P extends keyof Contracts
  ? Contract<P, O> extends { output: infer S extends z.ZodType }
    ? z.output<S>
    : never
  : unknown;
export type PluginRequest = <P extends string, O extends string>(
  pluginId: P,
  operation: O,
  ...args: undefined extends OperationInput<P, O>
    ? [body?: OperationInput<P, O>]
    : [body: OperationInput<P, O>]
) => Promise<OperationOutput<P, O>>;
export function operationContract(
  pluginId: string,
  name: string,
): { input: z.ZodType; output: z.ZodType; readOnly?: boolean } | undefined {
  const plugins: Record<
    string,
    Record<string, { input: z.ZodType; output: z.ZodType; readOnly?: boolean }>
  > = operationContracts;
  return Object.hasOwn(plugins, pluginId) && Object.hasOwn(plugins[pluginId] ?? {}, name)
    ? plugins[pluginId]?.[name]
    : undefined;
}
/** One checked facade: unknown extension results stay unknown; built-in responses are parsed. */
export function createPluginRequester(
  transport: (pluginId: string, operation: string, body: unknown) => Promise<unknown>,
): PluginRequest {
  return (async (pluginId: string, name: string, body: unknown = {}) => {
    const contract = operationContract(pluginId, name);
    const result = await transport(pluginId, name, contract ? contract.input.parse(body) : body);
    return contract ? contract.output.parse(result) : result;
  }) as PluginRequest;
}
