import type { AgentOperationId } from '../../packages/contracts/src/agent-operations';
import { checkImportForToken, submitImport, importStatusForToken } from './race-import';
import {
  weeklyReviewForToken,
  fuelingForToken,
  conditionsForToken,
  activityComparisonForToken,
  activitySamplesForToken,
  activityOptionsForToken,
  outcomeForToken,
  objectivesForToken,
  benchmarksForToken,
  strengthHistoryForToken,
} from './public/server';
import {
  libraryForToken,
  raceHistoryForToken,
  pastRacesForToken,
  raceOverviewForToken,
  raceProposalsForToken,
  raceRecordingForToken,
  raceIntervalsForToken,
  raceSplitsForToken,
  raceComparisonForToken,
  comparisonOptionsForToken,
} from './service';
type Handler = (token: string, body: unknown) => Promise<unknown>;

// Keep service bindings server-only. A missing or extra binding is a compile error.
export const agentHandlers = {
  'activity-samples': activitySamplesForToken,
  'activity-comparison-options': activityOptionsForToken,
  'activity-comparison': activityComparisonForToken,
  'weekly-review': weeklyReviewForToken,
  'file-library': libraryForToken,
  'race-comparison-options': comparisonOptionsForToken,
  'race-comparison': raceComparisonForToken,
  'race-splits': raceSplitsForToken,
  'race-intervals': raceIntervalsForToken,
  'race-recording': raceRecordingForToken,
  'race-overview': raceOverviewForToken,
  'past-races': pastRacesForToken,
  'race-import-check': checkImportForToken,
  'race-import': submitImport,
  'race-import-status': importStatusForToken,
  'race-proposals': raceProposalsForToken,
  'fueling-review': fuelingForToken,
  'effort-conditions': conditionsForToken,
  'training-outcome': outcomeForToken,
  objectives: objectivesForToken,
  benchmarks: benchmarksForToken,
  'strength-history': strengthHistoryForToken,
  'race-history': raceHistoryForToken,
} satisfies Record<AgentOperationId, Handler>;
