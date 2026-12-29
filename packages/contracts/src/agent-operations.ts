import type { agentSchemas } from './agent-schemas';

// Possible sensitive fields. The service narrows these to the actual scope and request.
export const agentCapabilityData = {
  benchmarks: ['results', 'recordings'],
  comparisonOptions: ['recordings', 'sensors'],
  comparisons: ['recordings', 'sensors'],
  conditions: ['conditions'],
  fueling: ['nutrition'],
  library: ['files'],
  objectives: ['objectives'],
  outcomes: ['objectives', 'training'],
  pastRaces: ['races'],
  raceAnalysis: ['races', 'recordings', 'sensors'],
  raceComparison: ['races', 'recordings', 'sensors'],
  raceHistory: ['races', 'feedback', 'results'],
  raceImportStatus: ['races', 'proposals'],
  raceImport: ['races', 'results', 'feedback'],
  raceIntervals: ['races', 'recordings', 'sensors'],
  raceOverview: ['races', 'results', 'feedback'],
  raceProposals: ['races', 'proposals'],
  raceSplits: ['races', 'recordings', 'sensors'],
  samples: ['heartRateReadings', 'gpsCoordinates'],
  strength: ['performedExercises'],
  weekly: ['training', 'notes'],
} as const;
export type AgentCapability = keyof typeof agentCapabilityData;

export type AgentOperation = {
  owner: 'activity-records' | 'agent-bridge' | 'race-analysis' | 'training';
  capability: AgentCapability;
  input: keyof typeof agentSchemas;
  output: keyof typeof agentSchemas;
  args: 'race' | 'filters' | 'file';
  help: string;
  limit: number;
  demoBudget: boolean;
  kind: 'read' | 'proposal';
};

// External JSON POST operations only. Never enumerate workspace or owner operations here.
export const agentOperations = {
  'activity-samples': {
    owner: 'activity-records',
    capability: 'samples',
    input: 'activitySamplesQuery',
    output: 'activitySamplesResult',
    args: 'file',
    help: '--file <query.json> [--out <file>] (one shared id and revision, streams heartRate or gps, optional window in elapsed seconds, next as after)',
    limit: 4096,
    demoBudget: true,
    kind: 'read',
  },
  'activity-comparison-options': {
    owner: 'activity-records',
    capability: 'comparisonOptions',
    input: 'activityComparisonOptionsQuery',
    output: 'activityComparisonOptions',
    args: 'file',
    help: '--file <query.json> [--out <file>] (shared recordings and revisions)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'activity-comparison': {
    owner: 'activity-records',
    capability: 'comparisons',
    input: 'activityComparisonRequest',
    output: 'activityComparisonResult',
    args: 'file',
    help: '--file <query.json> [--out <file>] (2–6 sources with bounds, or ordered benchmark attempts with the baseline first)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'weekly-review': {
    owner: 'agent-bridge',
    capability: 'weekly',
    input: 'weeklyReviewQuery',
    output: 'weeklyReview',
    args: 'file',
    help: '--file <week.json> [--out <file>] (weeklyReviewQuery, read-only, week last/current/date and optional planningWeek current/next/date, optional objective reference from objectives with separately authorized outcomeEvidence, multisport true for sport load and the previous matching dates)',
    limit: 4096,
    demoBudget: true,
    kind: 'read',
  },
  'file-library': {
    owner: 'agent-bridge',
    capability: 'library',
    input: 'agentLibraryQuery',
    output: 'agentLibraryResult',
    args: 'filters',
    help: '[--file <filters.json>] [--out <file>] (use agentLibraryQuery, follow nextOffset)',
    limit: 4096,
    demoBudget: false,
    kind: 'read',
  },
  'race-comparison-options': {
    owner: 'race-analysis',
    capability: 'raceComparison',
    input: 'comparisonOptionsQuery',
    output: 'comparisonOptions',
    args: 'file',
    help: '--file <query.json> [--out <file>] (raceId, optional search and page)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-comparison': {
    owner: 'race-analysis',
    capability: 'raceComparison',
    input: 'raceComparisonQuery',
    output: 'raceComparisonResult',
    args: 'file',
    help: '--file <query.json> [--out <file>] (raceIds, baselineId, metric, optional detail and includeSensors)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-splits': {
    owner: 'race-analysis',
    capability: 'raceSplits',
    input: 'raceSplitsQuery',
    output: 'raceSplitsResult',
    args: 'file',
    help: '--file <splits.json> [--out <file>] (raceSplitsQuery, preset km, 5km, mile, halves or terrain, use splitAccess.stamp from race-recording)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-intervals': {
    owner: 'race-analysis',
    capability: 'raceIntervals',
    input: 'raceIntervalsQuery',
    output: 'raceIntervalsResult',
    args: 'file',
    help: '--file <intervals.json> [--out <file>] (raceIntervalsQuery, up to 4 sections in seconds or meters, use intervalAccess.stamp from race-recording)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-recording': {
    owner: 'race-analysis',
    capability: 'raceAnalysis',
    input: 'raceRecordingQuery',
    output: 'raceRecording',
    args: 'race',
    help: '<race-id> [--out <file>] (read existing coverage only, requires race analysis and activity history)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-overview': {
    owner: 'race-analysis',
    capability: 'raceOverview',
    input: 'raceOverviewQuery',
    output: 'raceOverview',
    args: 'race',
    help: '<race-id> [--out <file>] (read a selected planning or history race under its existing grant)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'past-races': {
    owner: 'race-analysis',
    capability: 'pastRaces',
    input: 'pastRaceQuery',
    output: 'pastRaceResponse',
    args: 'file',
    help: '--file <rows.json> [--out <file>] (pastRaceQuery, up to 25 rows, read only. Use each new row contextDigest for one reviewed pastRace.create proposal.)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-import-check': {
    owner: 'race-analysis',
    capability: 'raceImport',
    input: 'raceImportCheck',
    output: 'raceImportCheckResult',
    args: 'file',
    help: '--file <rows.json> [--out <file>] (raceImportCheck, up to 60 rows and 20 downloads. Simulates only. Check capabilities, scoped evidence, exceptions and contextDigest.)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-import': {
    owner: 'race-analysis',
    capability: 'raceImport',
    input: 'raceImportSubmit',
    output: 'raceImportReceipt',
    args: 'file',
    help: '--file <proposal.json> [--out <file>] (raceImportSubmit, same rows plus contextDigest, summary and UUID idempotencyKey. Only the owner can select, confirm and apply.)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'proposal',
  },
  'race-import-status': {
    owner: 'race-analysis',
    capability: 'raceImportStatus',
    input: 'raceImportStatusQuery',
    output: 'raceImportStatus',
    args: 'file',
    help: '--file <query.json> [--out <file>] (raceImportStatusQuery, proposalId and optional page. Use nextPage and follow recovery. Check race-proposals before retrying.)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-proposals': {
    owner: 'race-analysis',
    capability: 'raceProposals',
    input: 'raceProposalsQuery',
    output: 'raceProposalsPage',
    args: 'filters',
    help: '[--file <filters.json>] [--out <file>] (raceProposalsQuery, own approved races only. Use nextBefore as before, pending is never a saved result.)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'fueling-review': {
    owner: 'race-analysis',
    capability: 'fueling',
    input: 'fuelingQuery',
    output: 'fuelingReview',
    args: 'file',
    help: '--file <query.json> [--out <file>] (shared raceId, optional focusId, temperature and untested trial)',
    limit: 4096,
    demoBudget: true,
    kind: 'read',
  },
  'effort-conditions': {
    owner: 'activity-records',
    capability: 'conditions',
    input: 'conditionTarget',
    output: 'effortConditions',
    args: 'file',
    help: '--file <query.json> [--out <file>] (kind and id of a shared activity, workout or race)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'training-outcome': {
    owner: 'training',
    capability: 'outcomes',
    input: 'outcomeQuery',
    output: 'trainingOutcome',
    args: 'file',
    help: '--file <query.json> [--out <file>] (outcomeQuery version 1 with phaseId, objectiveId and objectiveRevision, read-only)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  objectives: {
    owner: 'training',
    capability: 'objectives',
    input: 'objectiveQuery',
    output: 'objectivePage',
    args: 'file',
    help: '--file <query.json> [--out <file>] (objectiveQuery with phaseId and optional candidate)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  benchmarks: {
    owner: 'training',
    capability: 'benchmarks',
    input: 'benchmarkQuery',
    output: 'benchmarkPage',
    args: 'file',
    help: '--file <query.json> [--out <file>] (benchmarkQuery, use {} for protocols and benchmarkId for history)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'strength-history': {
    owner: 'training',
    capability: 'strength',
    input: 'strengthHistoryQuery',
    output: 'strengthHistoryResult',
    args: 'file',
    help: '--file <query.json> [--out <file>] (strengthHistoryQuery, limit 1–10, pass next as after, requires training history and performed sets)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
  'race-history': {
    owner: 'race-analysis',
    capability: 'raceHistory',
    input: 'raceHistoryQuery',
    output: 'raceHistoryResult',
    args: 'filters',
    help: '[--file <filters.json>] [--out <file>] (read after owner approval, raceHistoryQuery, page starts at 1, totals.recorded and coverage span all pages, missingPaths open owner lists, access.published enables classifications and approved source evidence, never fetch a results URL automatically)',
    limit: 256 * 1024,
    demoBudget: true,
    kind: 'read',
  },
} as const satisfies Record<string, AgentOperation>;
export type AgentOperationId = keyof typeof agentOperations;
export function isAgentOperation(id: string): id is AgentOperationId {
  return Object.hasOwn(agentOperations, id);
}

// A signed catalog may describe new JSON operations to a compatible older client.
// Do not accept custom paths, executable handlers or arbitrary HTTP methods.
export type PublicAgentCommand = Pick<AgentOperation, 'args' | 'help' | 'kind' | 'limit'> & {
  transport: 'json-post';
  protocol: 1;
  sensitive: readonly string[];
  id: string;
  input: string;
  output: string;
  capability: AgentCapability;
  owner: string;
};
export function agentCommandCatalog(): PublicAgentCommand[] {
  return Object.entries(agentOperations).map(
    ([id, { args, help, kind, limit, input, output, capability, owner }]) => ({
      id,
      transport: 'json-post',
      protocol: 1,
      sensitive: agentCapabilityData[capability],
      args,
      help,
      kind,
      limit,
      input,
      output,
      capability,
      owner,
    }),
  );
}
