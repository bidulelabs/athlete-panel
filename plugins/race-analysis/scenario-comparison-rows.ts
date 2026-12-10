import type { RacePlan } from '@athlete-panel/contracts';
import { duration } from '@athlete-panel/ui/format';
import { litres } from './carry';
import {
  arrivalRangeLabel,
  clockTime,
  cutoffMarginText,
  effortAndWeatherText,
  finishTime,
} from './presentation';
import { heaviestLeg, type ScenarioOutcome, type scenarioChanges } from './scenarios';

export type CellNote = { text: string; late?: boolean };
export type ComparisonCell = { main: string; late?: boolean; notes?: CellNote[] };
type Changes = ReturnType<typeof scenarioChanges> | null;

export const finishText = ({ finish }: ScenarioOutcome) =>
  finish.timeOfDay
    ? clockTime(finish.timeOfDay.seconds)
    : finish.fromStart
      ? `${finishTime(finish.fromStart.seconds)} after the start`
      : 'Unknown';

export const assumptionText = (
  assumption: Pick<RacePlan, 'effortPercent' | 'weatherPercent'>,
  { stopSeconds }: ScenarioOutcome,
  noChangeText: string,
) => `${effortAndWeatherText(assumption) ?? noChangeText} · ${duration(stopSeconds)} of stops`;

const marginNote = (arrival: Pick<ScenarioOutcome['finish'], 'cutoffMarginSeconds'>) =>
  arrival.cutoffMarginSeconds === null
    ? []
    : [{ text: cutoffMarginText(arrival)!, late: arrival.cutoffMarginSeconds < 0 }];

function finishCell(outcome: ScenarioOutcome, changes: Changes): ComparisonCell {
  const range = arrivalRangeLabel(outcome.finish)?.range;
  const delta = changes?.finishDeltaMinutes ?? null;
  const deltaText =
    delta === null
      ? null
      : delta === 0
        ? 'Same as the plan'
        : `${duration(Math.abs(delta) * 60)} ${delta > 0 ? 'later' : 'earlier'}`;
  return {
    main: finishText(outcome),
    notes: [
      ...(deltaText ? [{ text: deltaText }] : []),
      ...(range ? [{ text: `range ${range}` }] : []),
    ],
  };
}

function carryCell({ carry }: ScenarioOutcome): ComparisonCell {
  if (!carry) return { main: 'Unknown' };
  const { leg: heaviest, label: legName } = heaviestLeg(carry);
  if (heaviest.waterNeededMillilitres === null) return { main: 'No water need set' };
  const capacity = carry.carryCapacityMillilitres;
  return {
    main: `${legName.replace(/^./, (first) => first.toUpperCase())} needs ${litres(heaviest.waterNeededMillilitres)}`,
    notes: [
      {
        text: capacity === null ? 'no bottle size set' : `bottles hold ${litres(capacity)}`,
        late: heaviest.waterOverCapacity,
      },
    ],
  };
}

export function comparisonRows(planOutcome: ScenarioOutcome) {
  const planFinish = planOutcome.finish;
  return [
    { key: 'finish', label: 'Expected finish', cell: finishCell },
    {
      key: 'time',
      label: 'Moving · stopped',
      cell: ({ movingSeconds, stopSeconds }: ScenarioOutcome): ComparisonCell => ({
        main: `${movingSeconds === null ? 'Unknown' : duration(movingSeconds)} · ${duration(stopSeconds)}`,
      }),
    },
    ...(planFinish.cutoffSeconds === null
      ? []
      : [
          {
            key: 'finish-cutoff',
            label: `Finish cutoff ${clockTime(planFinish.cutoffSeconds)}`,
            cell: ({ finish }: ScenarioOutcome): ComparisonCell => ({
              main: cutoffMarginText(finish) ?? 'Unknown',
              late: finish.cutoffMarginSeconds !== null && finish.cutoffMarginSeconds < 0,
            }),
          },
        ]),
    ...planOutcome.cutoffs.map((planCutoff) => ({
      key: planCutoff.stationId,
      label: `${planCutoff.name} · cutoff ${clockTime(planCutoff.cutoffSeconds!)}`,
      cell: ({ cutoffs }: ScenarioOutcome): ComparisonCell => {
        const cutoff = cutoffs.find((candidate) => candidate.stationId === planCutoff.stationId)!;
        return {
          main: cutoff.timeOfDay
            ? `${clockTime(cutoff.timeOfDay.seconds)} · latest ${clockTime(cutoff.timeOfDay.highSeconds)}`
            : 'Unknown',
          notes: marginNote(cutoff),
        };
      },
    })),
    {
      key: 'carry',
      label: 'What to carry',
      cell: carryCell,
    },
  ];
}
