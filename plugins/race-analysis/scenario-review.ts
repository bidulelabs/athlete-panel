import type {
  CourseEstimate,
  RacePlan,
  RaceScenario,
  RaceScenarioOutcome,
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
  raceDate: string,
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
    name: scenario.name,
    planAssumption: assumptionText(plan, planOutcome, 'Estimate as is'),
    assumption: assumptionText(scenario, outcome, 'No effort or weather change'),
    weatherSource: scenario.weatherSource
      ? weatherSourceText(scenario.weatherSource, raceDate)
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
