import type { RaceCourseBaseline, TrainingEvent } from '../packages/contracts/src';
import type { Transaction } from '../packages/host/src/db';
import { isDeployedPluginEnabled } from '../packages/host/src/plugins';
import { readRaceCourseSummary } from '../plugins/race-analysis/public/server';

export { scenarioBasedOn } from '../plugins/race-analysis/public/server';

export const readRaceCourseIfEnabled = async (raceId: string, tx: Transaction) =>
  isDeployedPluginEnabled('race-analysis') ? readRaceCourseSummary(raceId, tx) : null;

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
