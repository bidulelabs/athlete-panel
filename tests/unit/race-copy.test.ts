import { describe, expect, it } from 'vitest';
import {
  emptyRaceNutrition,
  type CommandInput,
  type RacePlan,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import {
  copyFromRaceCommand,
  copyNoticeText,
  partsInCommand,
  pastEffortsOffer,
  racesToCopyFrom,
  replacedByCopy,
} from '../../plugins/race-analysis/race-copy';

const courseId = '00000000-0000-4000-8000-000000000020';
const event = (suffix: string, date: string, kind: TrainingEvent['kind'] = 'race') => ({
  id: `00000000-0000-4000-8000-0000000001${suffix}`,
  revision: 1,
  title: `Race ${suffix}`,
  kind,
  date,
  notes: '',
});
const racePlanOf = (eventId: string, values: Partial<RacePlan> = {}): RacePlan => ({
  id: `00000000-0000-4000-8000-0000000002${eventId.slice(-2)}`,
  revision: 3,
  eventId,
  target: 'Finish comfortably',
  briefing: '',
  pacing: [],
  assumptions: [],
  openQuestions: [],
  startTime: null,
  finishCutoff: null,
  stations: [],
  nutrition: emptyRaceNutrition,
  gear: [],
  effortPercent: 0,
  weatherPercent: 0,
  weatherNote: '',
  writtenFor: { courseId, target: 'Finish comfortably' },
  ...values,
});
const foodPlan: RacePlan['nutrition'] = {
  ...emptyRaceNutrition,
  targets: { ...emptyRaceNutrition.targets, carbohydrateGramsPerHour: 70 },
  schedule: [{ productId: '00000000-0000-4000-8000-000000000040', servings: 1, everyMinutes: 30 }],
  cues: [{ when: 'Long climbs', text: 'Eat on the gentler approach' }],
  breakfast: 'Oats and banana',
};
const briefing = { briefing: 'Start easy, push after the pass.' };
const writtenBeforeRemoval = { assumptions: ['Dry trail'], openQuestions: ['Poles?'] };

const thisRace = event('01', '2027-04-04');
const thisRaceId = thisRace.id;
const sourceRace = event('02', '2027-03-07');
const source = racePlanOf(sourceRace.id, {
  nutrition: foodPlan,
  ...briefing,
  ...writtenBeforeRemoval,
});
const bothParts = { foodPlan: true, briefing: true };

describe('races to copy from', () => {
  it('lists the other races that hold a food plan or a briefing, nearest first, past ones included', () => {
    const farAway = event('03', '2028-09-10');
    const nearAfter = event('04', '2027-04-18');
    const farBefore = event('05', '2026-08-29');
    const events = [thisRace, farAway, sourceRace, nearAfter, farBefore];
    const plans = [
      racePlanOf(farAway.id, { nutrition: foodPlan }),
      source,
      racePlanOf(nearAfter.id, { briefing: 'Short course' }),
      racePlanOf(farBefore.id, { briefing: 'Long climb first' }),
    ];
    expect(racesToCopyFrom(events, plans, [], thisRace).map(({ race }) => race.title)).toEqual([
      'Race 04',
      'Race 02',
      'Race 05',
      'Race 03',
    ]);
  });

  it('leaves out a race whose plan holds only assumptions and open questions', () => {
    const textLinesOnly = event('03', '2027-04-10');
    const plans = [racePlanOf(textLinesOnly.id, writtenBeforeRemoval)];
    expect(racesToCopyFrom([thisRace, textLinesOnly], plans, [], thisRace)).toEqual([]);
  });

  it('leaves out the race itself, a goal, a race without a plan and a plan with only a target', () => {
    const goal = event('03', '2027-04-10', 'goal');
    const withoutPlan = event('04', '2027-04-11');
    const targetOnly = event('05', '2027-04-12');
    const events = [thisRace, goal, withoutPlan, targetOnly];
    const plans = [
      racePlanOf(thisRaceId, { nutrition: foodPlan }),
      racePlanOf(goal.id, { nutrition: foodPlan }),
      racePlanOf(targetOnly.id),
    ];
    expect(racesToCopyFrom(events, plans, [], thisRace)).toEqual([]);
  });
});

describe('copy from another race command', () => {
  it('creates the plan with what was chosen when the race has none, and never copies the target', () => {
    expect(copyFromRaceCommand(source, bothParts, undefined, thisRaceId, courseId)).toEqual({
      action: 'racePlan.create',
      values: { eventId: thisRaceId, nutrition: foodPlan, ...briefing, courseId },
    });
  });

  it('replaces the food plan and the briefing of a saved plan without sending the course', () => {
    const saved = racePlanOf(thisRaceId, {
      nutrition: { ...emptyRaceNutrition, recovery: 'Rice' },
      briefing: 'Old briefing',
    });
    expect(copyFromRaceCommand(source, bothParts, saved, thisRaceId, courseId)).toEqual({
      action: 'racePlan.update',
      id: saved.id,
      expectedRevision: 3,
      values: { nutrition: foodPlan, ...briefing },
    });
  });

  it('leaves the briefing and the course alone when only the food plan is chosen', () => {
    const saved = racePlanOf(thisRaceId, { briefing: 'Mine' });
    expect(
      copyFromRaceCommand(source, { foodPlan: true, briefing: false }, saved, thisRaceId, courseId),
    ).toEqual({
      action: 'racePlan.update',
      id: saved.id,
      expectedRevision: 3,
      values: { nutrition: foodPlan },
    });
  });

  it('leaves the food plan alone when only the briefing is chosen', () => {
    const saved = racePlanOf(thisRaceId, {
      nutrition: { ...emptyRaceNutrition, breakfast: 'Mine' },
    });
    const command = copyFromRaceCommand(
      source,
      { foodPlan: false, briefing: true },
      saved,
      thisRaceId,
      courseId,
    ) as Extract<CommandInput, { action: 'racePlan.update' }>;
    expect(Object.keys(command.values)).toEqual(['briefing']);
  });

  it('sends nothing when no part is chosen, with or without a saved plan', () => {
    const nothing = { foodPlan: false, briefing: false };
    const saved = racePlanOf(thisRaceId);
    expect(copyFromRaceCommand(source, nothing, undefined, thisRaceId, courseId)).toBeNull();
    expect(copyFromRaceCommand(source, nothing, saved, thisRaceId, courseId)).toBeNull();
  });

  it('sends nothing when the race already holds what would be copied', () => {
    const alreadyCopied = racePlanOf(thisRaceId, { nutrition: foodPlan, ...briefing });
    expect(copyFromRaceCommand(source, bothParts, alreadyCopied, thisRaceId, courseId)).toBeNull();
  });

  it('sends only the fields that differ from the saved plan', () => {
    const saved = racePlanOf(thisRaceId, briefing);
    const command = copyFromRaceCommand(source, bothParts, saved, thisRaceId, courseId) as Extract<
      CommandInput,
      { action: 'racePlan.update' }
    >;
    expect(command.values).toEqual({ nutrition: foodPlan });
  });
});

describe('what a copy replaces', () => {
  const saved = racePlanOf(thisRaceId, {
    nutrition: { ...emptyRaceNutrition, recovery: 'Rice' },
    briefing: 'Old briefing',
  });

  it('names the food plan and the briefing a copy overwrites', () => {
    const command = copyFromRaceCommand(source, bothParts, saved, thisRaceId, courseId);
    expect(replacedByCopy(command, saved)).toEqual({ foodPlan: true, briefing: true });
  });

  it('names only the part the copy changes', () => {
    const command = copyFromRaceCommand(
      source,
      { foodPlan: true, briefing: false },
      saved,
      thisRaceId,
      courseId,
    );
    expect(replacedByCopy(command, saved)).toEqual({ foodPlan: true, briefing: false });
  });

  it('replaces nothing when the saved plan has nothing written in that part', () => {
    const targetOnly = racePlanOf(thisRaceId);
    const command = copyFromRaceCommand(source, bothParts, targetOnly, thisRaceId, courseId);
    expect(replacedByCopy(command, targetOnly)).toEqual({ foodPlan: false, briefing: false });
  });

  it('replaces nothing when the race has no plan or nothing is sent', () => {
    const created = copyFromRaceCommand(source, bothParts, undefined, thisRaceId, courseId);
    expect(replacedByCopy(created, undefined)).toEqual({ foodPlan: false, briefing: false });
    expect(replacedByCopy(null, saved)).toEqual({ foodPlan: false, briefing: false });
  });
});

describe('parts a copy command carries', () => {
  const saved = racePlanOf(thisRaceId, { nutrition: foodPlan });

  it('names the food plan and the briefing a create carries', () => {
    const command = copyFromRaceCommand(source, bothParts, undefined, thisRaceId, courseId);
    expect(partsInCommand(command)).toEqual(bothParts);
  });

  it('leaves out a part the saved plan already holds, so a notice never names it', () => {
    const command = copyFromRaceCommand(source, bothParts, saved, thisRaceId, courseId);
    expect(partsInCommand(command)).toEqual({ foodPlan: false, briefing: true });
  });

  it('carries nothing when there is no command', () => {
    expect(partsInCommand(null)).toEqual({ foodPlan: false, briefing: false });
  });
});

describe('races offered for their past efforts', () => {
  const other = event('06', '2027-06-20');
  const noEfforts = { toCopy: 0, skipped: 0 };

  it('offers a race with past efforts and no plan, a race whose efforts are all in this one, and keeps the nearest first', () => {
    const efforts = event('07', '2027-04-10');
    const alreadyHere = event('08', '2027-04-20');
    const events = [thisRace, other, efforts, alreadyHere];
    const offered = racesToCopyFrom(
      events,
      [],
      [
        { raceId: efforts.id, revision: 4, toCopy: 3, skipped: 0 },
        { raceId: alreadyHere.id, revision: 7, toCopy: 0, skipped: 2 },
      ],
      thisRace,
    );
    expect(offered).toEqual([
      {
        race: efforts,
        racePlan: undefined,
        pastEffortCounts: { toCopy: 3, skipped: 0 },
        pastEffortsRevision: 4,
      },
      {
        race: alreadyHere,
        racePlan: undefined,
        pastEffortCounts: { toCopy: 0, skipped: 2 },
        pastEffortsRevision: 7,
      },
    ]);
  });

  it('leaves out a race with no plan and no past effort, and ignores the counts listed for this race', () => {
    expect(
      racesToCopyFrom(
        [thisRace, other],
        [],
        [
          { raceId: other.id, revision: 1, ...noEfforts },
          { raceId: thisRaceId, revision: 1, toCopy: 4, skipped: 0 },
        ],
        thisRace,
      ),
    ).toEqual([]);
  });

  it('gives a race with a plan and efforts both', () => {
    expect(
      racesToCopyFrom(
        [thisRace, sourceRace],
        [source],
        [{ raceId: sourceRace.id, revision: 3, toCopy: 2, skipped: 1 }],
        thisRace,
      ),
    ).toEqual([
      {
        race: sourceRace,
        racePlan: source,
        pastEffortCounts: { toCopy: 2, skipped: 1 },
        pastEffortsRevision: 3,
      },
    ]);
  });
});

describe('what can be copied of the past efforts', () => {
  it('tells apart no effort, all already in the race, over the limit and available', () => {
    expect(pastEffortsOffer({ toCopy: 0, skipped: 0 }, 5)).toEqual({ kind: 'no-efforts' });
    expect(pastEffortsOffer({ toCopy: 0, skipped: 3 }, 5)).toEqual({
      kind: 'already-in-race',
      skipped: 3,
    });
    expect(pastEffortsOffer({ toCopy: 4, skipped: 1 }, 5)).toEqual({
      kind: 'available',
      toCopy: 4,
      skipped: 1,
    });
  });

  it('allows exactly the room left and refuses one more', () => {
    expect(pastEffortsOffer({ toCopy: 3, skipped: 0 }, 17).kind).toBe('available');
    expect(pastEffortsOffer({ toCopy: 3, skipped: 0 }, 18)).toEqual({
      kind: 'over-limit',
      toCopy: 3,
      room: 2,
    });
    expect(pastEffortsOffer({ toCopy: 1, skipped: 0 }, 20)).toMatchObject({
      kind: 'over-limit',
      room: 0,
    });
  });
});

describe('the notice after a copy', () => {
  const plan = { foodPlan: true, briefing: false };
  it('keeps the wording of a copy without past efforts', () => {
    expect(copyNoticeText(plan, 0, 0, 'Lakeside 10K')).toBe(
      'Copied the food plan from Lakeside 10K.',
    );
    expect(copyNoticeText(bothParts, 0, 0, 'Lakeside 10K')).toBe(
      'Copied the food plan and the briefing from Lakeside 10K.',
    );
  });

  it('names the past efforts alone, with the food plan, and with every part', () => {
    const none = { foodPlan: false, briefing: false };
    expect(copyNoticeText(none, 1, 0, 'Lakeside 10K')).toBe(
      'Copied 1 past effort from Lakeside 10K.',
    );
    expect(copyNoticeText(plan, 3, 0, 'Lakeside 10K')).toBe(
      'Copied the food plan and 3 past efforts from Lakeside 10K.',
    );
    expect(copyNoticeText(bothParts, 3, 0, 'Lakeside 10K')).toBe(
      'Copied the food plan, the briefing and 3 past efforts from Lakeside 10K.',
    );
  });

  it('says how many were already in the race', () => {
    expect(copyNoticeText(plan, 2, 1, 'Lakeside 10K')).toBe(
      'Copied the food plan and 2 past efforts from Lakeside 10K. 1 already in this race was skipped.',
    );
    expect(copyNoticeText(plan, 2, 3, 'Lakeside 10K')).toContain(
      '3 already in this race were skipped.',
    );
  });
});
