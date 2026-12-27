import { outcomeQuerySchema, trainingOutcomeSchema } from '@athlete-panel/contracts';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { build } from 'esbuild';
import { z } from 'zod';
import { registry } from '../instance/registry.metadata';
import {
  weeklyReviewQuerySchema,
  fuelingQuerySchema,
  fuelingReviewSchema,
  weeklyReviewSchema,
  weeklyPreviewSchema,
  agentCoachingHistorySchema,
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
  conditionTargetSchema,
  effortConditionsSchema,
  conditionCommandSchema,
  conditionGroupingSchema,
  activityComparisonRequestSchema,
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
  objectiveQuerySchema,
  objectivePageSchema,
  objectiveCommandSchema,
  phaseObjectiveViewSchema,
  objectivePreviewSchema,
  benchmarkPageSchema,
  benchmarkQuerySchema,
  benchmarkAttemptRefSchema,
  benchmarkCommandSchema,
  strengthHistoryQuerySchema,
  agentStrengthHistorySchema,
  raceHistoryQuerySchema,
  pastRaceQuerySchema,
  pastRaceResponseSchema,
  raceHistoryResultSchema,
  agentProposalCommandsSchema,
  proposalSubmissionSchema,
} from '../packages/contracts/src';
import { agentSourceInfoSchema } from '../packages/contracts/src/agent-source-info';
import { readPackageVersion } from './lib/release-data';

const root = resolve(import.meta.dirname, '..');
const destination = join(root, 'apps/web/public/agent-setup');
const source = (path: string) => readFile(join(root, path), 'utf8');

async function bundle(version: string) {
  const notices = await source('THIRD_PARTY_NOTICES.md');
  const catalogLicense = notices.match(
    /### `pe-st\/garmin-connect-export`[\s\S]*?```text\n([\s\S]*?)```/,
  )?.[1];
  if (!catalogLicense) throw new Error('Missing activity catalog license.');
  const licenses = [
    await source('LICENSE'),
    await source('node_modules/zod/LICENSE'),
    catalogLicense,
  ];
  const result = await build({
    absWorkingDir: root,
    entryPoints: ['scripts/agent.ts'],
    bundle: true,
    write: false,
    platform: 'node',
    format: 'esm',
    target: 'node22.13',
    define: { ATHLETE_PANEL_AGENT_RELEASE: JSON.stringify(version) },
    banner: { js: `/* Athlete Panel v${version}\n${licenses.join('\n')}*/` },
    metafile: true,
  });
  // This public download may only include the CLI, shared contracts and Zod.
  for (const name of Object.keys(result.metafile.inputs)) {
    if (
      !/^(scripts\/(agent|lib\/(agent-client|agent-history|history-session))\.ts|packages\/contracts\/src\/.+|node_modules\/(.*\/)?zod\/.+)$/.test(
        name,
      )
    )
      throw new Error(`Unexpected agent download input: ${name}`);
  }
  for (const output of Object.values(result.metafile.outputs))
    if (output.imports.some((entry) => !entry.path.startsWith('node:')))
      throw new Error('Agent download requires an external package.');
  return result.outputFiles[0].contents;
}

async function skill(name: 'planning' | 'coaching' | 'troubleshooting') {
  const id = name === 'troubleshooting' ? name : `training-${name}`;
  return (await source(`.agents/skills/athlete-panel-${id}/SKILL.md`))
    .replaceAll(
      '../../../.agents/skills/athlete-panel-training-coaching/references/',
      'references/',
    )
    .replaceAll(
      '../../../docs/development.md#historical-review-and-annual-planning-commands',
      'start.md#work-within-the-approved-scope',
    )
    .replaceAll('../../../docs/development.md', 'start.md')
    .replaceAll('../../../docs/reference/contracts.json', 'contracts.json')
    .replaceAll(/\.\.\/\.\.\/\.\.\/packages\/contracts\/src\/(index|domain)\.ts/g, 'contracts.json')
    .replaceAll(/\.\.\/athlete-panel-training-(planning|coaching)\/SKILL.md/g, '$1.md')
    .replace(
      'Canonical CLI examples are in the development guide.',
      'See the [setup guide](start.md) for CLI examples. Replace ORIGIN with the instance origin in every command.',
    )
    .replaceAll(/pnpm agent (?:--url ORIGIN )?/g, 'node athlete-panel.mjs --url ORIGIN ')
    .replace(' (or its advanced stdin configuration path)', '')
    .replace('Canonical source: this file. Claude discovery copies are generated from it.', '');
}

async function generate() {
  const version = await readPackageVersion(root);
  const cli = await bundle(version);
  const sha256 = createHash('sha256').update(cli).digest('hex');
  const guide = (await source('scripts/agent-setup.md'))
    .replace('{{VERSION}}', version)
    .replace('{{SHA256}}', sha256);
  const options = { reused: 'ref', unrepresentable: 'any' } as const;
  const contracts = {
    agentSourceInfo: z.toJSONSchema(agentSourceInfoSchema, options),
    history: {
      request: z.toJSONSchema(historyQuerySchema, options),
      response: z.toJSONSchema(historyResponseSchema, options),
    },
    fuelingQuery: z.toJSONSchema(fuelingQuerySchema, options),
    fuelingReview: z.toJSONSchema(fuelingReviewSchema, options),
    weeklyReviewQuery: z.toJSONSchema(weeklyReviewQuerySchema, options),
    weeklyReview: z.toJSONSchema(weeklyReviewSchema, options),
    weeklyPreview: z.toJSONSchema(weeklyPreviewSchema, options),
    agentCoachingHistory: z.toJSONSchema(agentCoachingHistorySchema, options),
    agentLibraryQuery: z.toJSONSchema(agentLibraryQuerySchema),
    agentLibraryResult: z.toJSONSchema(agentLibraryResultSchema),
    agentFileDownload: z.toJSONSchema(libraryRevisionSchema),
    raceRecordingQuery: z.toJSONSchema(raceSelectionSchema, options),
    raceRecording: z.toJSONSchema(raceRecordingSchema, options),
    raceIntervalsQuery: z.toJSONSchema(raceIntervalsQuerySchema, options),
    conditionTarget: z.toJSONSchema(conditionTargetSchema, options),
    effortConditions: z.toJSONSchema(effortConditionsSchema, options),
    conditionCommand: z.toJSONSchema(conditionCommandSchema, options),
    conditionGrouping: z.toJSONSchema(conditionGroupingSchema, options),
    activityComparisonRequest: z.toJSONSchema(activityComparisonRequestSchema, options),
    activityComparisonQuery: z.toJSONSchema(activityComparisonQuerySchema, options),
    activityComparisonResult: z.toJSONSchema(activityComparisonResultSchema, options),
    activityComparisonOptionsQuery: z.toJSONSchema(activityComparisonOptionsQuerySchema, options),
    activityComparisonOptions: z.toJSONSchema(activityComparisonOptionsSchema, options),
    raceComparisonQuery: z.toJSONSchema(raceComparisonQuerySchema, options),
    raceComparisonResult: z.toJSONSchema(raceComparisonResultSchema, options),
    comparisonOptionsQuery: z.toJSONSchema(comparisonOptionsQuerySchema, options),
    comparisonOptions: z.toJSONSchema(comparisonOptionsSchema, options),
    raceSplitsQuery: z.toJSONSchema(raceSplitsQuerySchema, options),
    raceIntervalsResult: z.toJSONSchema(raceIntervalsResultSchema, options),
    raceSplitsResult: z.toJSONSchema(raceSplitsResultSchema, options),
    raceImportCheck: z.toJSONSchema(raceImportCheckSchema, options),
    raceImportSubmit: z.toJSONSchema(raceImportSubmitSchema, options),
    raceImportStatusQuery: z.toJSONSchema(raceImportStatusQuerySchema, options),
    raceImportStatus: z.toJSONSchema(raceImportStatusSchema, options),
    raceImportCheckResult: z.toJSONSchema(raceImportCheckResultSchema, options),
    raceImportReceipt: z.toJSONSchema(raceImportReceiptSchema, options),
    raceProposalsQuery: z.toJSONSchema(raceProposalsQuerySchema, options),
    raceProposalsPage: z.toJSONSchema(raceProposalsPageSchema, options),
    raceOverviewQuery: z.toJSONSchema(raceSelectionSchema, options),
    raceOverview: z.toJSONSchema(raceOverviewSchema, options),
    pastRaceQuery: z.toJSONSchema(pastRaceQuerySchema, options),
    pastRaceResponse: z.toJSONSchema(pastRaceResponseSchema, options),
    objectiveQuery: z.toJSONSchema(objectiveQuerySchema, options),
    outcomeQuery: z.toJSONSchema(outcomeQuerySchema, options),
    trainingOutcome: z.toJSONSchema(trainingOutcomeSchema, options),
    objectivePage: z.toJSONSchema(objectivePageSchema, options),
    objectiveCommand: z.toJSONSchema(objectiveCommandSchema, options),
    phaseObjectiveView: z.toJSONSchema(phaseObjectiveViewSchema, options),
    objectivePreview: z.toJSONSchema(objectivePreviewSchema, options),
    benchmarkQuery: z.toJSONSchema(benchmarkQuerySchema, options),
    benchmarkPage: z.toJSONSchema(benchmarkPageSchema, options),
    benchmarkAttemptRef: z.toJSONSchema(benchmarkAttemptRefSchema, options),
    benchmarkCommand: z.toJSONSchema(benchmarkCommandSchema, options),
    strengthHistoryQuery: z.toJSONSchema(strengthHistoryQuerySchema, options),
    strengthHistoryResult: z.toJSONSchema(agentStrengthHistorySchema, options),
    raceHistoryQuery: z.toJSONSchema(raceHistoryQuerySchema, options),
    raceHistoryResult: z.toJSONSchema(raceHistoryResultSchema, options),
    agentRaceMatches: z.toJSONSchema(agentRaceMatchesSchema, options),
    agentProposal: z.toJSONSchema(proposalSubmissionSchema, options),
    agentCommands: z.toJSONSchema(agentProposalCommandsSchema, options),
  };
  const coaching = await skill('coaching');
  const assets = {
    'athlete-panel.mjs': cli,
    'cli.json': JSON.stringify({ version, sha256 }) + '\n',
    'start.md': guide,
    'planning.md': await skill('planning'),
    'coaching.md': coaching,
    'troubleshooting.md': await skill('troubleshooting'),
    'contracts.json': JSON.stringify(contracts) + '\n',
  };
  await mkdir(destination, { recursive: true });
  for (const [file, contents] of Object.entries(assets))
    await writeFile(join(destination, file), contents);
  // Publish only the Markdown references linked from the canonical coaching skill.
  await mkdir(join(destination, 'references'), { recursive: true });
  for (const [, file] of coaching.matchAll(/\]\((references\/[a-z-]+\.md)\)/g)) {
    const text = await source('.agents/skills/athlete-panel-training-coaching/' + file);
    await writeFile(join(destination, file), text.replaceAll('../SKILL.md', '../coaching.md'));
  }
}

if (registry.some(({ enabled, manifest }) => enabled && manifest.id === 'agent-bridge'))
  await generate();
else await rm(destination, { recursive: true, force: true });
