import type { TrainingEvent } from '../packages/contracts/src';
import type { Transaction } from '../packages/host/src/db';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import {
  readRaceCourseSummary,
  readRaceScenarioOutcomes,
} from '../plugins/race-analysis/public/server';

export { scenarioBasedOn } from '../plugins/race-analysis/public/server';

export const readRaceCourseIfEnabled = async (raceId: string, tx: Transaction) =>
  isDeployedPluginEnabled('race-analysis') ? readRaceCourseSummary(raceId, tx) : null;

export const readRaceScenarioOutcomesIfEnabled = async (
  ...[scenarios, state, tx]: Parameters<typeof readRaceScenarioOutcomes>
) =>
  isDeployedPluginEnabled('race-analysis') ? readRaceScenarioOutcomes(scenarios, state, tx) : [];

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
