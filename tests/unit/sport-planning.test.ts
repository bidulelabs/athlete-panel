import { describe, expect, it } from 'vitest';
import {
  activitySchema,
  agentCommandsSchema,
  planSchema,
  canLinkSport,
  classifyGarminSport,
  emptyWorkspace,
  garminSportTypes,
  sportGroup,
  sportSelectionLabel,
  workoutSchema,
  type CommandInput,
} from '@athlete-panel/contracts';
import { applyCommands, validateWorkspace } from '../../plugins/training/engine';
import { weeklySummary } from '../../plugins/training/summary';
import { historyFields } from '../../plugins/training/history-summary';
import { auditTitle } from '../../plugins/training/history-title';
import { normalizeActivities } from '../../plugins/garmin/normalize';
import {
  correctActivitySport,
  preserveSportCorrection,
} from '../../plugins/activity-records/sport-correction';
import {
  boundedContext,
  assertBounded,
  assertReadableSources,
} from '../../plugins/agent-bridge/proposal-validation';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const day = '2026-10-25';
const base = {
  id: id(1),
  title: 'Mountain session',
  sport: 'other',
  sportSubgroup: 'mountaineering',
  schedule: { kind: 'independent' as const, date: day },
};
const create = (values = {}) =>
  applyCommands(emptyWorkspace(), [{ action: 'workout.create', values: { ...base, ...values } }], {
    actor: 'owner',
  }).state;

it('keeps a recorded session as a duplicate candidate when its plan has no start date', () => {
  const session = { ...base, sport: 'running', sportSubgroup: null };
  const state = create(session);
  state.plans = [planSchema.parse({ id: id(2), revision: 1, title: 'Undated plan' })];
  state.workouts = [
    workoutSchema.parse({
      ...state.workouts[0],
      schedule: { kind: 'plan', planId: id(2), day: 1 },
      completion: { status: 'completed', source: 'manual', activityId: null, performedDate: day },
    }),
  ];
  const commands = agentCommandsSchema.parse([
    { action: 'workout.create', values: { ...session, id: id(3) } },
    {
      action: 'workout.complete',
      id: id(3),
      expectedRevision: 1,
      values: { status: 'completed', performedDate: day },
    },
  ]);
  const result = applyCommands(state, commands, { actor: 'agent' });
  expect(() =>
    assertBounded(
      result.changes,
      state,
      result.state,
      {
        from: day,
        to: day,
        includeNotes: false,
        allowWorkoutLogs: true,
      },
      commands,
    ),
  ).toThrowError(expect.objectContaining({ code: 'workout_match' }));
});
const recorded = (values = {}) =>
  activitySchema.parse({
    id: id(2),
    revision: 1,
    provider: 'garmin',
    externalId: '555:999',
    title: 'Hiking is only a title',
    ...classifyGarminSport({ typeId: '37', typeKey: 'mountaineering', parentTypeId: '4' }),
    startedAt: `${day}T00:30:00Z`,
    localDate: day,
    dateSource: 'provider',
    durationSeconds: 4500,
    distanceMeters: 7000,
    elevationMeters: 900,
    averageHeartRateBpm: null,
    ...values,
  });

describe('Garmin classification and migration-ready planning', () => {
  it('round-trips an older unresolved recording without inventing a source subtype or touching other activities', () => {
    const legacy = recorded({
      sport: 'other',
      sportSubgroup: undefined,
      sportResolution: undefined,
    });
    const selection = { sport: 'winter_sports', sportSubgroup: 'backcountry_skiing' };
    const corrected = correctActivitySport(legacy, selection);
    expect(sportSelectionLabel(corrected)).toBe('Winter sports · Ski touring');
    expect(correctActivitySport(corrected, null)).toEqual(legacy);
    expect(sportSelectionLabel(legacy)).toBe('Other (unresolved)');
    const confirmedOther = correctActivitySport(corrected, { sport: 'other', sportSubgroup: null });
    expect(sportSelectionLabel(confirmedOther)).toBe('Other');
    expect(confirmedOther.importedSport).toEqual(corrected.importedSport);
    const native = recorded({ ...selection, sportResolution: 'resolved' });
    expect(correctActivitySport(native, selection)).toBe(native);
    expect(preserveSportCorrection(native)).toBe(native);
  });

  it('describes the sport, source and title of a correction and its reset in training history', () => {
    const original = recorded({
      sport: 'other',
      sportSubgroup: undefined,
      sportResolution: undefined,
    });
    const corrected = correctActivitySport(original, {
      sport: 'winter_sports',
      sportSubgroup: 'backcountry_skiing',
    });
    const restored = correctActivitySport(corrected, null);
    const correction = {
      entity: 'activity' as const,
      id: original.id,
      before: original,
      after: corrected,
    };
    const reset = { ...correction, before: corrected, after: restored };
    const source = 'Athlete correction · Recorded as Other (unresolved)';
    expect(historyFields(correction, 'metric', [])).toEqual(
      expect.arrayContaining([
        { label: 'Sport group', before: 'Other', after: 'Winter sports' },
        { label: 'Sport subgroup', before: 'Not set', after: 'Ski touring' },
        { label: 'Sport source', before: 'Imported sport', after: source },
      ]),
    );
    expect(historyFields(reset, 'metric', [])).toEqual(
      expect.arrayContaining([
        { label: 'Sport group', before: 'Winter sports', after: 'Other' },
        { label: 'Sport subgroup', before: 'Ski touring', after: 'Not set' },
        { label: 'Sport source', before: source, after: 'Imported sport' },
      ]),
    );
    expect(auditTitle('activity.setSport', corrected.title)).toBe(
      `Corrected the sport for ${corrected.title}`,
    );
    expect(auditTitle('activity.resetSport', restored.title)).toBe(
      `Restored the imported sport for ${restored.title}`,
    );
  });

  it('shows readable sport groups and subgroups for planned workout edits in history', () => {
    const before = create().workouts[0]!;
    const after = { ...before, sport: 'winter_sports', sportSubgroup: 'backcountry_skiing' };
    expect(
      historyFields({ entity: 'workout', id: before.id, before, after }, 'metric', []),
    ).toEqual([
      { label: 'Sport group', before: 'Other', after: 'Winter sports' },
      { label: 'Sport subgroup', before: 'Mountaineering', after: 'Ski touring' },
    ]);
  });
  it('resolves every pinned identity without collapsing hiking and mountaineering', () => {
    for (const type of garminSportTypes.filter((type) => type.typeId !== '17')) {
      const result = classifyGarminSport(type);
      expect(result.sportResolution, type.typeKey).toBe('resolved');
      expect(result.sport).toBe(sportGroup(type.typeKey)?.typeKey);
      expect(result.sportSubgroup).toBe(type.parentTypeId === '17' ? null : type.typeKey);
    }
    expect(
      classifyGarminSport({ typeKey: 'hiking', typeId: '3', parentTypeId: '17' }),
    ).toMatchObject({ sport: 'hiking', sportSubgroup: null });
    expect(sportSelectionLabel(recorded())).toBe('Other · Mountaineering');
    expect(canLinkSport({ sport: 'hiking' }, recorded())).toBe(false);
    expect(canLinkSport({ sport: 'other' }, recorded())).toBe(true);
    expect(canLinkSport(base, recorded())).toBe(true);
    expect(canLinkSport({ sport: 'other', sportSubgroup: 'rock_climbing' }, recorded())).toBe(true);
    expect(canLinkSport({ sport: 'other', sportSubgroup: 'trail_running' }, recorded())).toBe(
      false,
    );
    expect(canLinkSport(base, recorded({ sportSubgroup: 'trail_running' }))).toBe(false);
    expect(
      canLinkSport(
        { sport: 'other' },
        recorded({ sport: 'other', sportSubgroup: null, sportResolution: undefined }),
      ),
    ).toBe(false);
  });

  it('retains unknown keys and conflicting provider references without guessing parents', () => {
    for (const source of [
      { typeKey: 'new_mountain_sport', typeId: '999', parentTypeId: '4' },
      { typeKey: 'mountaineering', typeId: '37', parentTypeId: '3' },
    ]) {
      const classified = classifyGarminSport(source);
      expect(classified).toMatchObject({ sport: source.typeKey, sportResolution: 'unresolved' });
      expect(canLinkSport(base, classified)).toBe(false);
    }
  });

  it('maps list metrics including zero, missing and IF above one without extra inference', () => {
    const rows = normalizeActivities(
      [
        {
          activityId: '999',
          ownerId: '555',
          activityName: 'Run title',
          activityType: { typeKey: 'mountaineering', typeId: 37, parentTypeId: 4 },
          startTimeGMT: '2026-10-24 23:30:00',
          startTimeLocal: '2026-10-25 01:30:00',
          trainingStressScore: 0,
          intensityFactor: 1.2,
          normPower: 0,
        },
      ],
      'Europe/Paris',
    );
    expect(rows[0]).toMatchObject({
      sport: 'other',
      sportSubgroup: 'mountaineering',
      garminActivityType: { typeId: '37', typeKey: 'mountaineering', parentTypeId: '4' },
      localDate: day,
      trainingStressScore: 0,
      intensityFactor: 1.2,
      normalizedPowerWatts: 0,
    });
  });

  it('preserves partial status and annotations across repeated links and omitted updates', () => {
    let state = create();
    state.activities.push(recorded());
    const run = (commands: CommandInput[]) =>
      (state = applyCommands(state, commands, { actor: 'owner' }).state);
    run([
      {
        action: 'workout.complete',
        id: id(1),
        expectedRevision: 1,
        values: {
          status: 'partial',
          performedDate: day,
          reason: 'Stopped early',
          notes: 'Line one\nLine two',
          rpe: 7,
        },
      },
    ]);
    run([{ action: 'workout.link', id: id(1), expectedRevision: 2, activityId: id(2) }]);
    const completion = state.workouts[0]!.completion;
    expect(completion).toMatchObject({
      status: 'partial',
      reason: 'Stopped early',
      notes: 'Line one\nLine two',
      rpe: 7,
      durationSeconds: 4500,
    });
    run([
      {
        action: 'workout.link',
        id: id(1),
        expectedRevision: state.workouts[0]!.revision,
        activityId: id(2),
      },
    ]);
    expect(state.workouts[0]!.completion).toEqual(completion);
    run([
      {
        action: 'workout.complete',
        id: id(1),
        expectedRevision: state.workouts[0]!.revision,
        values: { status: 'completed', performedDate: day },
      },
    ]);
    expect(state.workouts[0]!.completion).toMatchObject({
      reason: 'Stopped early',
      notes: 'Line one\nLine two',
      rpe: 7,
    });
    expect(() =>
      validateWorkspace({
        ...state,
        activities: [recorded({ sport: 'hiking', sportSubgroup: null })],
      }),
    ).toThrow(/sports/);
  });

  it('excludes rest days from totals and rejects their prescriptions and completion', () => {
    const rest = { kind: 'rest', sport: null, sportSubgroup: null };
    const state = create(rest);
    expect(weeklySummary(state, '2026-10-19')).toMatchObject({
      planned: { sessions: 0 },
      sportBreakdown: [],
      plannedStatus: { pending: 0 },
    });
    for (const extra of [
      { durationSeconds: 0 },
      { plannedElevationGainMeters: 0 },
      { exercises: [{ name: 'Squat' }] },
    ]) {
      expect(() => create({ ...rest, ...extra })).toThrow(/Rest/);
    }
    expect(() =>
      applyCommands(
        state,
        [
          {
            action: 'workout.complete',
            id: id(1),
            expectedRevision: 1,
            values: { status: 'completed', performedDate: day },
          },
        ],
        { actor: 'owner' },
      ),
    ).toThrow(/Rest/);
  });

  it('keeps zero elevation, prescriptions, long text and older snapshots readable', () => {
    const narrative = 'a\n'.repeat(10000);
    const state = create({
      plannedElevationGainMeters: 0,
      notes: narrative,
      exercises: [
        {
          name: 'Squat',
          sets: 3,
          repetitions: '8–10',
          weightKg: 20,
          loadDescription: 'per hand',
          instructions: 'Private instruction',
        },
        { name: 'Plank', repetitions: '30 sec', loadDescription: 'Bodyweight' },
        { name: 'Pull-up', repetitions: 'AMRAP', restSeconds: 60 },
      ],
    });
    expect(
      weeklySummary(state, '2026-10-19').sportBreakdown[0]!.planned.elevationMeters,
    ).toMatchObject({ value: 0, missingCount: 0 });
    expect(() => create({ notes: narrative + 'x' })).toThrow();
    const redacted = boundedContext(state, { from: day, to: day, includeNotes: false });
    expect(redacted.workouts[0]).toMatchObject({
      notes: '',
      plannedElevationGainMeters: 0,
      sportSubgroup: 'mountaineering',
      exercises: [
        {
          name: 'Squat',
          sets: 3,
          repetitions: '8–10',
          weightKg: 20,
          loadDescription: 'per hand',
          instructions: '',
        },
        { name: 'Plank' },
        { name: 'Pull-up' },
      ],
    });
    expect(() =>
      assertReadableSources(
        [
          {
            action: 'workout.duplicate',
            id: id(1),
            expectedRevision: 1,
            values: { schedule: base.schedule },
          },
        ],
        state,
        { from: day, to: day, includeNotes: false },
      ),
    ).toThrow(/notes/);
    expect(
      workoutSchema.parse({ ...base, sport: 'running', sportSubgroup: undefined, revision: 1 }),
    ).toMatchObject({ sport: 'running', completion: null });
  });
});
