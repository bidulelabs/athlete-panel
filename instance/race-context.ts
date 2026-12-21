import {
  canReadActivityDate,
  hasRunningOrHikingGarminRoute,
  type GrantScope,
  type RaceCourseBaseline,
  type RaceEffortCommand,
  type TrainingEvent,
} from '../packages/contracts/src';
import { canonical, digest } from '../packages/host/src/crypto';
import { readTransaction, type Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import { readActivityRoute, saveActivityRoute } from '../plugins/activity-records/public/server';
import { readGarminActivityRoute } from '../plugins/garmin/public/server';
import {
  applyRaceEfforts,
  agentMatches,
  simulateRaceLinks,
  storeRecordedRoutes,
  checkRaceEfforts,
  createdEffortActivityIds,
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

export const readGarminRoutesForEfforts = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
) => {
  const garminRoutes = new Map<string, string>();
  if (commands.length === 0) return garminRoutes;
  assertRaceAnalysisEnabled();
  const activityIds = createdEffortActivityIds(commands, access);
  if (!isDeployedPluginEnabled('garmin')) return garminRoutes;
  for (const activityId of activityIds) {
    const route = await readTransaction((tx) => readActivityRoute(tx, activityId));
    if (
      !route ||
      route.gpx !== null ||
      !hasRunningOrHikingGarminRoute(route.activity) ||
      !canReadActivityDate(access, route.activity.localDate)
    )
      continue;
    const gpx = await readGarminActivityRoute(route.activity.externalId);
    if (gpx) garminRoutes.set(activityId, gpx);
  }
  return garminRoutes;
};

const storeGarminRoutes = async (garminRoutes: ReadonlyMap<string, string>, tx: Transaction) => {
  for (const [activityId, gpx] of garminRoutes) {
    const route = await readActivityRoute(tx, activityId);
    if (route?.gpx === null) await saveActivityRoute(tx, activityId, gpx);
  }
};

export const readRaceEffortOutcomesOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
  garminRoutes: ReadonlyMap<string, string> = new Map(),
) => {
  if (commands.length === 0) return { outcomes: [], reviewedSources: [] };
  assertRaceAnalysisEnabled();
  await storeGarminRoutes(garminRoutes, tx);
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

export function readRaceMatches(...args: Parameters<typeof agentMatches>) {
  assertRaceAnalysisEnabled();
  return agentMatches(...args);
}
export function checkRaceLinks(...args: Parameters<typeof simulateRaceLinks>) {
  assertRaceAnalysisEnabled();
  return simulateRaceLinks(...args);
}
export function writeRecordedRoutes(...args: Parameters<typeof storeRecordedRoutes>) {
  assertRaceAnalysisEnabled();
  return storeRecordedRoutes(...args);
}
