import type { CommandInput, RacePlan, TrainingEvent } from '@athlete-panel/contracts';
import { daysFrom } from '../training/public/shared';
import { nutritionIsWritten } from './race-plan-form';

export type RaceCopyParts = { foodPlan: boolean; briefing: boolean };
export type RaceToCopyFrom = { race: TrainingEvent; racePlan: RacePlan };

const briefingFields = ['briefing', 'assumptions', 'openQuestions'] as const;

export const briefingIsWritten = (racePlan: RacePlan) =>
  racePlan.briefing !== '' || racePlan.assumptions.length > 0 || racePlan.openQuestions.length > 0;

export function racesToCopyFrom(
  events: readonly TrainingEvent[],
  racePlans: readonly RacePlan[],
  race: Pick<TrainingEvent, 'id' | 'date'>,
): RaceToCopyFrom[] {
  return events
    .filter((event) => event.kind === 'race' && event.id !== race.id)
    .flatMap((event) => {
      const racePlan = racePlans.find((candidate) => candidate.eventId === event.id);
      return racePlan && (nutritionIsWritten(racePlan.nutrition) || briefingIsWritten(racePlan))
        ? [{ race: event, racePlan }]
        : [];
    })
    .sort(
      (a, b) =>
        Math.abs(daysFrom(race.date, a.race.date)) - Math.abs(daysFrom(race.date, b.race.date)),
    );
}

export function copyFromRaceCommand(
  source: RacePlan,
  parts: RaceCopyParts,
  racePlan: RacePlan | undefined,
  raceId: string,
  courseId: string | null,
): CommandInput | null {
  const copied = {
    ...(parts.foodPlan && { nutrition: source.nutrition }),
    ...(parts.briefing && {
      briefing: source.briefing,
      assumptions: source.assumptions,
      openQuestions: source.openQuestions,
    }),
  };
  if (Object.keys(copied).length === 0) return null;
  if (!racePlan)
    return { action: 'racePlan.create', values: { eventId: raceId, ...copied, courseId } };
  const changed = Object.fromEntries(
    Object.entries(copied).filter(
      ([field, value]) =>
        JSON.stringify(value) !== JSON.stringify(racePlan[field as keyof typeof copied]),
    ),
  );
  if (Object.keys(changed).length === 0) return null;
  const briefingChanged = briefingFields.some((field) => field in changed);
  return {
    action: 'racePlan.update',
    id: racePlan.id,
    expectedRevision: racePlan.revision,
    values: { ...changed, ...(briefingChanged ? { courseId } : {}) },
  };
}

export function partsInCommand(command: CommandInput | null): RaceCopyParts {
  if (command?.action !== 'racePlan.create' && command?.action !== 'racePlan.update')
    return { foodPlan: false, briefing: false };
  return {
    foodPlan: 'nutrition' in command.values,
    briefing: briefingFields.some((field) => field in command.values),
  };
}

export function replacedByCopy(command: CommandInput | null, racePlan: RacePlan | undefined) {
  const parts = partsInCommand(command);
  if (command?.action !== 'racePlan.update' || !racePlan)
    return { foodPlan: false, briefing: false };
  return {
    foodPlan: parts.foodPlan && nutritionIsWritten(racePlan.nutrition),
    briefing: parts.briefing && briefingIsWritten(racePlan),
  };
}
