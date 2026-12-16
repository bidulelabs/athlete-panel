import type {
  PlanningScope,
  RaceCourseBaseline,
  RaceEffortCommand,
  TrainingEvent,
} from '../packages/contracts/src';
import { canonical, digest } from '../packages/host/src/crypto';
import type { Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import {
  applyRaceEfforts,
  checkRaceEfforts,
  readRaceCourseSummary,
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
        return course ? { eventId: race.id, ...course } : { eventId: race.id, course: null };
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
  scope: Pick<PlanningScope, 'raceIds' | 'from' | 'to'>,
  tx: Transaction,
) => {
  if (commands.length === 0) return [];
  assertRaceAnalysisEnabled();
  return (await checkRaceEfforts(commands, scope, tx)).outcomes;
};

export const applyRaceEffortsOrRefuse = async (
  commands: readonly RaceEffortCommand[],
  scope: Pick<PlanningScope, 'raceIds' | 'from' | 'to'>,
  tx: Transaction,
) => {
  assertRaceAnalysisEnabled();
  await applyRaceEfforts(commands, scope, tx);
};

export const isRaceAnalysisEnabled = () => isDeployedPluginEnabled('race-analysis');
