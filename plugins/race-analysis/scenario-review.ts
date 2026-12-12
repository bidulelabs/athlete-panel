import type {
  CourseEstimate,
  RacePlan,
  RaceScenario,
  RaceScenarioOutcome,
  TrainingEvent,
} from '@athlete-panel/contracts';
import type { TimedSection } from './race-day';
import { assumptionText, comparisonRows } from './scenario-comparison-rows';
import {
  scenarioChanges,
  scenarioNotices,
  scenarioOutcome,
  scenarioOutdatedReasons,
} from './scenarios';
import { weatherSourceText } from './weather-source';

type ScenarioReviewCourse = {
  courseId: string | null;
  estimate: CourseEstimate | null;
  sections: readonly TimedSection[];
};

export function scenarioReviewOutcome(
  scenario: RaceScenario,
  plan: RacePlan,
  course: ScenarioReviewCourse,
  race: Pick<TrainingEvent, 'id' | 'title' | 'date'>,
  units: string,
  carryInputs: Parameters<typeof scenarioOutcome>[4],
): RaceScenarioOutcome {
  const outcomeOf = (assumed: RaceScenario | null) =>
    scenarioOutcome(course.estimate, course.sections, plan, assumed, carryInputs);
  const planOutcome = outcomeOf(null);
  const outcome = outcomeOf(scenario);
  const changes = scenarioChanges(planOutcome, outcome, plan, scenario);
  return {
    scenarioId: scenario.id,
    eventId: race.id,
    raceTitle: race.title,
    raceDate: race.date,
    name: scenario.name,
    planAssumption: assumptionText(plan, planOutcome, 'Estimate as is'),
    assumption: assumptionText(scenario, outcome, 'No effort or weather change'),
    weatherSource: scenario.weatherSource
      ? weatherSourceText(scenario.weatherSource, race.date)
      : null,
    rows: comparisonRows(planOutcome).map(({ label, cell }) => ({
      label,
      plan: cell(planOutcome, null),
      draft: cell(outcome, changes),
    })),
    reasons: changes.reasons,
    notices: scenarioNotices(scenario, outcome, []).flatMap(({ kind, title, body }) =>
      kind === 'outdated' ? [] : [{ kind, title, body }],
    ),
    outdatedReasons: scenarioOutdatedReasons(
      plan,
      course.courseId,
      course.estimate,
      scenario,
      units,
    ),
  };
}
