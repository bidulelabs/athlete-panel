import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  planningScopeSchema,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { applyCommands } from '../../plugins/training/engine';
import { boundedContext } from '../../plugins/agent-bridge/proposal-validation';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const [springRace, summerRace, autumnRace, lastYearRace, olderRace] = [1, 2, 3, 4, 5].map(id);
const raceTitles = new Map([
  [springRace, 'Synthetic spring race'],
  [summerRace, 'Synthetic summer race'],
  [autumnRace, 'Synthetic autumn race'],
  [lastYearRace, 'Synthetic last year race'],
  [olderRace, 'Synthetic older race'],
]);
const raceDates = new Map([
  [springRace, '2027-04-04'],
  [summerRace, '2027-06-20'],
  [autumnRace, '2027-09-18'],
  [lastYearRace, '2026-08-15'],
  [olderRace, '2026-02-07'],
]);
const day = (index: number) => `2026-10-${String(10 + index)}`;
const rehearsalWorkoutOf = new Map([
  [springRace, id(21)],
  [summerRace, id(22)],
  [autumnRace, id(23)],
]);
const raceCommands: CommandInput[] = [...raceTitles].map(([eventId, title]) => ({
  action: 'event.create',
  values: { id: eventId, title, kind: 'race', date: raceDates.get(eventId)! },
}));
const upcomingRaces = [springRace, summerRace, autumnRace];
const workspace = () =>
  applyCommands(
    emptyWorkspace(),
    [
      ...raceCommands,
      ...upcomingRaces.map((eventId, index) => ({
        action: 'racePlan.create' as const,
        values: { id: id(10 + index), eventId },
      })),
      ...upcomingRaces.flatMap((eventId, index) => [
        {
          action: 'workout.create' as const,
          values: {
            id: rehearsalWorkoutOf.get(eventId)!,
            title: `Long run ${index}`,
            sport: 'running',
            schedule: { kind: 'independent' as const, date: day(index) },
          },
        },
        {
          action: 'workout.complete' as const,
          id: rehearsalWorkoutOf.get(eventId)!,
          expectedRevision: 1,
          values: {
            status: 'completed' as const,
            performedDate: day(index),
            durationSeconds: 9600,
          },
        },
        {
          action: 'rehearsal.create' as const,
          values: {
            id: id(30 + index),
            eventId,
            workoutId: rehearsalWorkoutOf.get(eventId)!,
            items: [],
            extraFluidMillilitres: 500,
            stomach: 'comfortable',
            conditions: 'Synthetic conditions',
            lesson: `Lesson of rehearsal ${index}`,
          },
        },
      ]),
      ...[lastYearRace, olderRace].map((eventId, index) => ({
        action: 'raceReview.create' as const,
        values: {
          id: id(40 + index),
          eventId,
          raceDate: raceDates.get(eventId)!,
          planned: null,
          explanation: '',
          lessons: [
            { id: id(50 + index), kind: 'repeat' as const, text: `Lesson of race ${index}` },
          ],
        },
      })),
    ] as CommandInput[],
    { actor: 'owner' },
  ).state;
const scope = (values: Record<string, unknown>) =>
  planningScopeSchema.parse({
    from: '2026-10-01',
    to: '2027-10-01',
    includeNotes: false,
    ...values,
  });
const contextOf = (state: WorkspaceState, values: Record<string, unknown>) =>
  boundedContext(state, scope(values));
const eventIdsOf = (rows?: { eventId: string }[]) => rows?.map((row) => row.eventId);

describe('context of a connection for several races', () => {
  const state = workspace();

  it('holds the plans and rehearsals of every granted race and of no other', () => {
    const context = contextOf(state, {
      raceIds: [springRace, autumnRace],
      includeRehearsals: true,
    });
    expect(eventIdsOf(context.racePlans)).toEqual([springRace, autumnRace]);
    expect(eventIdsOf(context.rehearsals)).toEqual([springRace, autumnRace]);
  });

  it('holds no rehearsals unless they are included', () => {
    expect(contextOf(state, { raceIds: [springRace, autumnRace] })).not.toHaveProperty(
      'rehearsals',
    );
  });

  it('holds no race plans, rehearsals or lessons when no race is granted', () => {
    const context = contextOf(state, {});
    expect(context).not.toHaveProperty('racePlans');
    expect(context).not.toHaveProperty('rehearsals');
    expect(context).not.toHaveProperty('raceLessons');
  });

  it('shares one list of lessons from the races that are not granted', () => {
    const lessons = contextOf(state, {
      raceIds: [springRace, summerRace, lastYearRace],
      includeRaceLessons: true,
    }).raceLessons;
    expect(lessons?.map((lesson) => lesson.eventId)).toEqual([olderRace]);
    expect(
      contextOf(state, {
        raceIds: [springRace, summerRace],
        includeRaceLessons: true,
      }).raceLessons?.map((lesson) => lesson.eventId),
    ).toEqual([lastYearRace, olderRace]);
  });

  it('keeps the nutrition profile for a connection with races and hides it without', () => {
    const withNutrition = applyCommands(
      state,
      [
        {
          action: 'profile.set',
          expectedRevision: null,
          values: {
            displayName: 'Synthetic owner',
            nutrition: { products: [], carryCapacityMillilitres: 1000, preferences: '' },
          },
        },
      ] as unknown as CommandInput[],
      { actor: 'owner' },
    ).state;
    expect(contextOf(withNutrition, { raceIds: [springRace, summerRace] }).profile).toHaveProperty(
      'nutrition',
    );
    expect(contextOf(withNutrition, {}).profile).not.toHaveProperty('nutrition');
  });

  it('pins the context digest of the connection to a single race', () => {
    const digestOf = (values: Record<string, unknown>) =>
      digest(canonical(contextOf(state, { raceIds: [springRace], ...values })));
    expect(digestOf({})).toBe('06a3a85d877f794eb45de6d2008dc9f77a58a0fe26c7453bcf51ee91099e7dee');
    expect(digestOf({ includeRehearsals: true })).toBe(
      'e7a397e75a4eb1d4ca4b59e3dc9ce83f26f4abe4b76452fcefa18b58c4ae0283',
    );
    expect(digestOf({ includeRehearsals: true, includeRaceLessons: true })).toBe(
      'e369048f2ac8844bd3f5f6858f075b3ad8bec61a53f1495865d8ff6fe94ba484',
    );
  });
});
