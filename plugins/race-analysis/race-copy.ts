import {
  referenceLimit,
  type CommandInput,
  type RacePlanCopyCommand,
  type RacePastEffortsToCopy,
  type RacePlan,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { daysFrom } from '../training/public/shared';
import { nutritionIsWritten } from './race-plan-form';

export type RaceCopyParts = { foodPlan: boolean; briefing: boolean };
export type PastEffortCounts = Pick<RacePastEffortsToCopy['sources'][number], 'toCopy' | 'skipped'>;
export type RaceToCopyFrom = {
  race: TrainingEvent;
  racePlan: RacePlan | undefined;
  pastEffortCounts: PastEffortCounts;
  pastEffortsRevision: number;
};
export type PastEffortsOffer =
  | { kind: 'no-efforts' }
  | { kind: 'already-in-race'; skipped: number }
  | { kind: 'over-limit'; toCopy: number; room: number }
  | { kind: 'available'; toCopy: number; skipped: number };

const briefingFields = ['briefing', 'assumptions', 'openQuestions'] as const;

export const briefingIsWritten = (racePlan: RacePlan) =>
  racePlan.briefing !== '' || racePlan.assumptions.length > 0 || racePlan.openQuestions.length > 0;

export const count = (amount: number, noun: string) =>
  `${amount} ${noun}${amount === 1 ? '' : 's'}`;

export function pastEffortsOffer(
  { toCopy, skipped }: PastEffortCounts,
  pastEffortsInRace: number,
): PastEffortsOffer {
  if (toCopy === 0)
    return skipped === 0 ? { kind: 'no-efforts' } : { kind: 'already-in-race', skipped };
  const room = referenceLimit - pastEffortsInRace;
  return toCopy > room
    ? { kind: 'over-limit', toCopy, room }
    : { kind: 'available', toCopy, skipped };
}

export function partsToCopy(
  source: RaceToCopyFrom | undefined,
  wanted: RaceCopyParts & { pastEfforts: boolean },
  pastEffortsInRace: number,
) {
  const sourcePlan = source?.racePlan;
  return {
    foodPlan:
      sourcePlan !== undefined && nutritionIsWritten(sourcePlan.nutrition) && wanted.foodPlan,
    briefing: sourcePlan !== undefined && briefingIsWritten(sourcePlan) && wanted.briefing,
    pastEfforts:
      source !== undefined &&
      pastEffortsOffer(source.pastEffortCounts, pastEffortsInRace).kind === 'available' &&
      wanted.pastEfforts,
  };
}

export function racesToCopyFrom(
  events: readonly TrainingEvent[],
  racePlans: readonly RacePlan[],
  pastEffortsOfRaces: RacePastEffortsToCopy['sources'],
  race: Pick<TrainingEvent, 'id' | 'date'>,
): RaceToCopyFrom[] {
  return events
    .filter((event) => event.kind === 'race' && event.id !== race.id)
    .flatMap((event) => {
      const racePlan = racePlans.find((candidate) => candidate.eventId === event.id);
      const {
        toCopy = 0,
        skipped = 0,
        revision = 0,
      } = pastEffortsOfRaces.find((candidate) => candidate.raceId === event.id) ?? {};
      return (racePlan &&
        (nutritionIsWritten(racePlan.nutrition) || briefingIsWritten(racePlan))) ||
        toCopy + skipped > 0
        ? [
            {
              race: event,
              racePlan,
              pastEffortCounts: { toCopy, skipped },
              pastEffortsRevision: revision,
            },
          ]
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
): RacePlanCopyCommand | null {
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
  return {
    action: 'racePlan.update',
    id: racePlan.id,
    expectedRevision: racePlan.revision,
    values: changed,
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

export function copyNoticeText(
  copied: RaceCopyParts,
  copiedPastEfforts: number,
  skippedPastEfforts: number,
  sourceTitle: string,
) {
  const items = [
    copied.foodPlan && 'the food plan',
    copied.briefing && 'the briefing',
    copiedPastEfforts > 0 && count(copiedPastEfforts, 'past effort'),
  ].filter(Boolean);
  const copiedItems =
    items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items.at(-1)}` : items[0];
  const skipped =
    skippedPastEfforts > 0
      ? ` ${skippedPastEfforts} already in this race ${skippedPastEfforts === 1 ? 'was' : 'were'} skipped.`
      : '';
  return `Copied ${copiedItems} from ${sourceTitle}.${skipped}`;
}
