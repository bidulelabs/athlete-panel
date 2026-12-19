import {
  canReadActivityDate,
  hasRunningOrHikingGarminRoute,
  type GrantScope,
  type RaceCourseBaseline,
  type RaceEffortCommand,
  type TrainingEvent,
} from '../packages/contracts/src';
import { canonical, digest } from '../packages/host/src/crypto';
import type { Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import { readActivityRoute, saveActivityRoute } from '../plugins/activity-records/public/server';
import { readGarminActivityRoute } from '../plugins/garmin/public/server';
import {
  applyRaceEfforts,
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

const storeGarminRoutes = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) => {
  if (!isDeployedPluginEnabled('garmin')) return;
  for (const command of commands) {
    if (command.action !== 'raceEffort.create') continue;
    const route = await readActivityRoute(tx, command.values.activityId);
    if (
      !route ||
      route.gpx !== null ||
      !hasRunningOrHikingGarminRoute(route.activity) ||
      !canReadActivityDate(access, route.activity.localDate)
    )
      continue;
    const gpx = await readGarminActivityRoute(route.activity.externalId);
    if (gpx) await saveActivityRoute(tx, route.activity.id, gpx);
  }
};

export const readRaceEffortOutcomesOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) => {
  if (commands.length === 0) return { outcomes: [], reviewedSources: [] };
  assertRaceAnalysisEnabled();
  await storeGarminRoutes(commands, access, tx);
  const { outcomes, reviewedSources } = await checkRaceEfforts(commands, access, tx);
  return { outcomes, reviewedSources };
};

export const applyRaceEffortsOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  access: GrantScope,
  tx: Transaction,
) => {
  assertRaceAnalysisEnabled();
  await storeGarminRoutes(commands, access, tx);
  await applyRaceEfforts(commands, access, tx);
};

export const isRaceAnalysisEnabled = () => isDeployedPluginEnabled('race-analysis');
