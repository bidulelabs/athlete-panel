import { writeFile, readFile, mkdir } from 'node:fs/promises';
import { z } from 'zod';
import {
  workspaceEnvelopeSchema,
  ownerStatusSchema,
  onboardingStatusSchema,
  operationContracts,
  commandsSchema,
  proposalSubmissionSchema,
  agentProposalCommandsSchema,
  workspaceStateSchema,
  agentGrantValuesSchema,
  agentConnectionStartSchema,
  agentConnectionApprovalSchema,
  agentConnectionStatusSchema,
  historyQuerySchema,
  historyResponseSchema,
  agentRaceMatchesSchema,
  agentLibraryQuerySchema,
  agentLibraryResultSchema,
  libraryRevisionSchema,
  raceOverviewSchema,
  raceProposalsQuerySchema,
  raceImportCheckSchema,
  raceImportSubmitSchema,
  raceImportStatusQuerySchema,
  raceImportStatusSchema,
  raceImportCheckResultSchema,
  raceImportReceiptSchema,
  raceProposalsPageSchema,
  raceRecordingSchema,
  raceIntervalsQuerySchema,
  raceSplitsQuerySchema,
  activityComparisonQuerySchema,
  activityComparisonResultSchema,
  activityComparisonOptionsQuerySchema,
  activityComparisonOptionsSchema,
  raceComparisonQuerySchema,
  raceComparisonResultSchema,
  comparisonOptionsQuerySchema,
  comparisonOptionsSchema,
  raceIntervalsResultSchema,
  raceSplitsResultSchema,
  raceSelectionSchema,
  strengthHistoryQuerySchema,
  agentStrengthHistorySchema,
  raceHistoryQuerySchema,
  pastRaceQuerySchema,
  pastRaceResponseSchema,
  raceHistoryResultSchema,
  saveMatchesSchema,
  matchesSavedSchema,
  raceUploadInputSchema,
  raceMutationResultSchema,
} from '../packages/contracts/src';
import { onboardingSchema, onboardingActionSchema } from '../packages/contracts/src/onboarding';
import { manifestSchema } from '../packages/plugin-sdk/src';
const toJsonSchema = (schema: z.ZodType, options: { unrepresentable?: 'any' } = {}) =>
  z.toJSONSchema(schema, { ...options, reused: 'ref' });
const output =
  JSON.stringify(
    {
      version: 1,
      responses: {
        ownerStatus: toJsonSchema(ownerStatusSchema),
        workspace: toJsonSchema(workspaceEnvelopeSchema, { unrepresentable: 'any' }),
        onboarding: toJsonSchema(onboardingStatusSchema, { unrepresentable: 'any' }),
      },
      operations: Object.fromEntries(
        Object.entries(operationContracts).map(([plugin, operations]) => [
          plugin,
          Object.fromEntries(
            Object.entries(operations).map(([name, contract]) => [
              name,
              {
                input: toJsonSchema(contract.input, { unrepresentable: 'any' }),
                output: toJsonSchema(contract.output, { unrepresentable: 'any' }),
              },
            ]),
          ),
        ]),
      ),
      note: 'Generated from runtime schemas. Custom refinements additionally apply at runtime.',
      uploads: {
        'race-analysis/recording': {
          metadata: toJsonSchema(saveMatchesSchema),
          result: toJsonSchema(matchesSavedSchema),
          file: 'One GPX recording up to 10 MiB for one race with route set to manual.',
        },
        'race-analysis/track': {
          metadata: toJsonSchema(raceUploadInputSchema),
          result: toJsonSchema(raceMutationResultSchema),
          file: 'One multipart file, maximum 10 MiB; GPX course or GPX/FIT reference effort.',
        },
      },
      onboarding: {
        state: toJsonSchema(onboardingSchema),
        action: toJsonSchema(onboardingActionSchema, { unrepresentable: 'any' }),
      },
      commands: toJsonSchema(commandsSchema, { unrepresentable: 'any' }),
      agentLibraryQuery: toJsonSchema(agentLibraryQuerySchema),
      agentLibraryResult: toJsonSchema(agentLibraryResultSchema),
      agentFileDownload: toJsonSchema(libraryRevisionSchema),
      raceRecordingQuery: toJsonSchema(raceSelectionSchema),
      raceRecording: toJsonSchema(raceRecordingSchema),
      raceIntervalsQuery: toJsonSchema(raceIntervalsQuerySchema),
      activityComparisonQuery: toJsonSchema(activityComparisonQuerySchema),
      activityComparisonResult: toJsonSchema(activityComparisonResultSchema),
      activityComparisonOptionsQuery: toJsonSchema(activityComparisonOptionsQuerySchema),
      activityComparisonOptions: toJsonSchema(activityComparisonOptionsSchema),
      raceComparisonQuery: toJsonSchema(raceComparisonQuerySchema),
      raceComparisonResult: toJsonSchema(raceComparisonResultSchema),
      comparisonOptionsQuery: toJsonSchema(comparisonOptionsQuerySchema),
      comparisonOptions: toJsonSchema(comparisonOptionsSchema),
      raceSplitsQuery: toJsonSchema(raceSplitsQuerySchema),
      raceIntervalsResult: toJsonSchema(raceIntervalsResultSchema),
      raceSplitsResult: toJsonSchema(raceSplitsResultSchema),
      raceImportCheck: toJsonSchema(raceImportCheckSchema),
      raceImportSubmit: toJsonSchema(raceImportSubmitSchema),
      raceImportStatusQuery: toJsonSchema(raceImportStatusQuerySchema),
      raceImportStatus: toJsonSchema(raceImportStatusSchema),
      raceImportCheckResult: toJsonSchema(raceImportCheckResultSchema),
      raceImportReceipt: toJsonSchema(raceImportReceiptSchema),
      raceProposalsQuery: toJsonSchema(raceProposalsQuerySchema),
      raceProposalsPage: toJsonSchema(raceProposalsPageSchema),
      raceOverviewQuery: toJsonSchema(raceSelectionSchema),
      raceOverview: toJsonSchema(raceOverviewSchema),
      pastRaceQuery: toJsonSchema(pastRaceQuerySchema),
      pastRaceResponse: toJsonSchema(pastRaceResponseSchema),
      strengthHistoryQuery: toJsonSchema(strengthHistoryQuerySchema),
      strengthHistoryResult: toJsonSchema(agentStrengthHistorySchema),
      raceHistoryQuery: toJsonSchema(raceHistoryQuerySchema),
      raceHistoryResult: toJsonSchema(raceHistoryResultSchema),
      agentRaceMatches: toJsonSchema(agentRaceMatchesSchema),
      agentProposal: toJsonSchema(proposalSubmissionSchema, { unrepresentable: 'any' }),
      agentCommands: toJsonSchema(agentProposalCommandsSchema, { unrepresentable: 'any' }),
      workspace: toJsonSchema(workspaceStateSchema, { unrepresentable: 'any' }),
      plugin: toJsonSchema(manifestSchema, { unrepresentable: 'any' }),
      agentGrant: toJsonSchema(agentGrantValuesSchema, { unrepresentable: 'any' }),
      history: {
        request: toJsonSchema(historyQuerySchema),
        response: toJsonSchema(historyResponseSchema, { unrepresentable: 'any' }),
      },
      agentConnection: {
        start: toJsonSchema(agentConnectionStartSchema),
        approve: toJsonSchema(agentConnectionApprovalSchema, { unrepresentable: 'any' }),
        status: toJsonSchema(agentConnectionStatusSchema, { unrepresentable: 'any' }),
      },
    },
    null,
    2,
  ) + '\n';
const file = 'docs/reference/contracts.json';
if (process.argv.includes('--check')) {
  if ((await readFile(file, 'utf8').catch(() => '')) !== output)
    throw new Error('Generated contract reference is stale.');
} else {
  await mkdir('docs/reference', { recursive: true });
  await writeFile(file, output);
}
