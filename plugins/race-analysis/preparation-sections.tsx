'use client';

import type { PluginPageProps } from '@athlete-panel/ui';
import type { RaceAnalysis } from '@athlete-panel/contracts';
import { Fold } from './fold';
import { Nutrition } from './nutrition-tab';
import { nutritionIsWritten } from './race-plan-form';
import { Scenarios } from './scenario-list';
import type { PreparationSection, RaceDestination } from './race-tabs';

export function PreparationSections({
  analysis,
  estimateWithEffortAndWeather,
  data,
  request,
  reload,
  openSection,
  onToggle,
  onOpen,
}: Pick<PluginPageProps, 'data' | 'request'> & {
  analysis: RaceAnalysis;
  estimateWithEffortAndWeather: RaceAnalysis['estimate'];
  reload: () => Promise<RaceAnalysis | null>;
  openSection: PreparationSection | null;
  onToggle: (section: PreparationSection, open: boolean) => void;
  onOpen: (destination: RaceDestination) => void;
}) {
  const { race, course } = analysis;
  const racePlan = data.racePlans.find((candidate) => candidate.eventId === race.id);
  const scenarioCount = data.raceScenarios.filter(
    (scenario) => scenario.eventId === race.id,
  ).length;
  return (
    <div className="race-analysis race-folds race-preparation-sections">
      <Fold
        title="Scenarios"
        meta={`${scenarioCount} scenario${scenarioCount === 1 ? '' : 's'}`}
        open={openSection === 'scenarios'}
        onToggle={(open) => onToggle('scenarios', open)}
      >
        {openSection === 'scenarios' && (
          <Scenarios
            race={race}
            course={course}
            sections={analysis.sections}
            revision={analysis.revision}
            estimate={analysis.estimate}
            estimateReasons={analysis.estimateReasons}
            data={data}
            request={request}
            reload={reload}
            onOpenCourse={() => onOpen('course')}
            onOpenTab={onOpen}
          />
        )}
      </Fold>
      <Fold
        title="Nutrition"
        meta={
          racePlan && nutritionIsWritten(racePlan.nutrition) ? 'Food plan saved' : 'Not written yet'
        }
        open={openSection === 'nutrition'}
        onToggle={(open) => onToggle('nutrition', open)}
      >
        {openSection === 'nutrition' && (
          <Nutrition
            race={race}
            course={course}
            estimate={estimateWithEffortAndWeather}
            data={data}
            request={request}
          />
        )}
      </Fold>
    </div>
  );
}
