import {
  type GrantScope,
  type RaceCourseBaseline,
  type RaceEffortCommand,
  type TrainingEvent,
} from '../packages/contracts/src';
import { canonical, digest } from '../packages/host/src/crypto';
import type { Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import {
  applyRaceEfforts,
  agentMatches,
  readRaceHistory,
  readFueling,
  assertFuelingAccess,
  readAgentOverview,
  readRecordingCoverage,
  readRaceIntervals,
  readRaceSplits,
  readRaceComparison,
  comparisonOptions,
  verifySplitEvidence,
  simulateRaceLinks,
  simulateRaceResult,
  simulateRaceFeedback,
  simulateRaceImport,
  inspectPastRaces,
  simulatePastRace,
  assertNoCourseDependents,
  storeRecordedRoutes,
  checkRaceEfforts,
  readRaceCourseSummary,
  readRaceReferencesWithoutCourse,
  readRaceScenarioOutcomes,
} from '../plugins/race-analysis/public/server';

export { scenarioBasedOn } from '../plugins/race-analysis/public/server';

export const readRaceCourseIfEnabled = async (raceId: string, tx: Transaction) =>
  isDeployedPluginEnabled('race-analysis') ? readRaceCourseSummary(raceId, tx) : null;

export const readRaceScenarioOutcomesOrRefuse = async (
  ...[scenarios, state, tx]: Parameters<typeof readRaceScenarioOutcomes>
) => {
  if (scenarios.length === 0) return [];
  assert(
    isDeployedPluginEnabled('race-analysis'),
    'race_analysis_unavailable',
    'Race analysis is turned off, so Athlete Panel cannot compare race scenarios with the plan. The owner turns it on in Plugins.',
    409,
  );
  return readRaceScenarioOutcomes(scenarios, state, tx);
};

export const readRaceCoursesInDateOrder = (
  raceIds: readonly string[],
  events: readonly TrainingEvent[],
  tx: Transaction,
) =>
  Promise.all(
    events
      .filter((event) => event.kind === 'race' && raceIds.includes(event.id))
      .sort((first, second) => first.date.localeCompare(second.date))
      .map(async (race) => {
        const course = await readRaceCourseIfEnabled(race.id, tx);
        if (course) return { eventId: race.id, ...course };
        const references = isRaceAnalysisEnabled()
          ? await readRaceReferencesWithoutCourse(race.id, tx)
          : [];
        return references.length > 0
          ? { eventId: race.id, course: null, references }
          : { eventId: race.id, course: null };
      }),
  );

export const raceCourseBaselines = (
  raceCourses: Awaited<ReturnType<typeof readRaceCoursesInDateOrder>>,
): RaceCourseBaseline[] =>
  raceCourses.map((raceCourse) => ({
    eventId: raceCourse.eventId,
    courseDigest: digest(canonical(raceCourse)),
  }));

const assertRaceAnalysisEnabled = () =>
  assert(
    isDeployedPluginEnabled('race-analysis'),
    'race_analysis_unavailable',
    'Race analysis is turned off, so Athlete Panel cannot read or change past efforts. The owner turns it on in Plugins.',
    409,
  );

export const readRaceEffortOutcomesOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) => {
  if (commands.length === 0) return { outcomes: [], reviewedSources: [] };
  assertRaceAnalysisEnabled();
  const { outcomes, reviewedSources } = await checkRaceEfforts(commands, access, tx);
  return { outcomes, reviewedSources };
};

export const applyRaceEffortsOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) => {
  assertRaceAnalysisEnabled();
  await applyRaceEfforts(commands, access, tx);
};

export const isRaceAnalysisEnabled = () => isDeployedPluginEnabled('race-analysis');

export async function queryFueling(...args: Parameters<typeof readFueling>) {
  assertRaceAnalysisEnabled();
  return readFueling(...args);
}
export async function checkFuelingAccess(...args: Parameters<typeof assertFuelingAccess>) {
  assertRaceAnalysisEnabled();
  return assertFuelingAccess(...args);
}
export function queryRaceComparison(...args: Parameters<typeof readRaceComparison>) {
  assertRaceAnalysisEnabled();
  return readRaceComparison(...args);
}
export function queryComparisonOptions(...args: Parameters<typeof comparisonOptions>) {
  assertRaceAnalysisEnabled();
  return comparisonOptions(...args);
}
export function queryRaceSplits(...args: Parameters<typeof readRaceSplits>) {
  assertRaceAnalysisEnabled();
  return readRaceSplits(...args);
}
export function checkSplitEvidence(...args: Parameters<typeof verifySplitEvidence>) {
  assertRaceAnalysisEnabled();
  return verifySplitEvidence(...args);
}
export function queryRaceIntervals(...args: Parameters<typeof readRaceIntervals>) {
  assertRaceAnalysisEnabled();
  return readRaceIntervals(...args);
}
export function queryRaceRecording(...args: Parameters<typeof readRecordingCoverage>) {
  assertRaceAnalysisEnabled();
  return readRecordingCoverage(...args);
}
export function queryRaceOverview(...args: Parameters<typeof readAgentOverview>) {
  assertRaceAnalysisEnabled();
  return readAgentOverview(...args);
}
export function queryRaceHistory(...args: Parameters<typeof readRaceHistory>) {
  assertRaceAnalysisEnabled();
  return readRaceHistory(...args);
}
export function readRaceMatches(...args: Parameters<typeof agentMatches>) {
  assertRaceAnalysisEnabled();
  return agentMatches(...args);
}
export function queryPastRaces(...args: Parameters<typeof inspectPastRaces>) {
  assertRaceAnalysisEnabled();
  return inspectPastRaces(...args);
}
export function checkPastRace(...args: Parameters<typeof simulatePastRace>) {
  assertRaceAnalysisEnabled();
  return simulatePastRace(...args);
}
export async function assertRaceUndoAvailable(tx: Transaction, id: string) {
  assert(
    isRaceAnalysisEnabled(),
    'undo_conflict',
    'Enable Race analysis to check course dependencies before undoing this race.',
    409,
  );
  await assertNoCourseDependents(tx, id);
}
export function checkRaceResult(
  tx: Transaction,
  grantId: string,
  access: GrantScope,
  command: Parameters<typeof simulateRaceResult>[3] | Parameters<typeof simulateRaceFeedback>[3],
  expected: string,
  prior?: Parameters<typeof simulateRaceResult>[5],
) {
  assertRaceAnalysisEnabled();
  return command.action === 'raceFeedback.patch'
    ? simulateRaceFeedback(tx, grantId, access, command, expected, prior)
    : simulateRaceResult(tx, grantId, access, command, expected, prior);
}
export function checkRaceLinks(...args: Parameters<typeof simulateRaceLinks>) {
  assertRaceAnalysisEnabled();
  return simulateRaceLinks(...args);
}
export function writeRecordedRoutes(...args: Parameters<typeof storeRecordedRoutes>) {
  assertRaceAnalysisEnabled();
  return storeRecordedRoutes(...args);
}

export { matchingIdentity } from '../plugins/race-analysis/public/server';

export function checkRaceImport(...args: Parameters<typeof simulateRaceImport>) {
  assertRaceAnalysisEnabled();
  return simulateRaceImport(...args);
}
