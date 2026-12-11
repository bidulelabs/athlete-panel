import type { RaceCourseBaseline, TrainingEvent } from '../packages/contracts/src';
import type { Transaction } from '../packages/host/src/db';
import { assert } from '../packages/host/src/errors';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import {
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
  raceCourses.map((race) => {
    const estimate = 'estimate' in race ? race.estimate : null;
    return {
      eventId: race.eventId,
      courseId: 'courseId' in race ? race.courseId : null,
      courseEstimate: estimate && {
        seconds: estimate.seconds,
        lowSeconds: estimate.lowSeconds,
        highSeconds: estimate.highSeconds,
      },
    };
  });
