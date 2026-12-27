import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  workoutSchema,
  type CommandInput,
  type StrengthLoadEdit,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  strengthLoadEdits,
  strengthLoadChanges,
  strengthLogRows,
  strengthSetEdits,
} from '../../plugins/training/strength-loads';

const id = '00000000-0000-4000-8000-000000000001';
const state = emptyWorkspace();
state.workouts = [
  workoutSchema.parse({
    id,
    revision: 1,
    title: 'Gym',
    sport: 'fitness_equipment',
    schedule: { kind: 'independent', date: '2025-03-16' },
    exercises: [{ name: 'Carry' }, { name: 'Step-up' }, { name: 'Step-up' }],
    completion: {
      status: 'completed',
      performedDate: '2025-03-17',
      source: 'manual',
      activityId: null,
    },
  }),
];
const carry: StrengthLoadEdit = {
  exerciseId: 'slot-1',
  exerciseName: 'Carry',
  load: { weightKg: 16, equipment: '2 × 8 kg kettlebells' },
};
const step: StrengthLoadEdit = {
  exerciseId: 'slot-3',
  exerciseName: 'Step-up',
  load: { weightKg: 0 },
};
const log = (loads: StrengthLoadEdit[], expectedRevision = 1): CommandInput => ({
  action: 'workout.logStrengthLoads',
  id,
  expectedRevision,
  loads,
});
const recorded = () => applyCommands(state, [log([carry, step])], { actor: 'agent' }).state;

it.each([
  ['completed', 'slot-4', 'Carry', 'INVALID_EXERCISE'],
  ['completed', 'slot-1', 'Step-up', 'INVALID_EXERCISE'],
  ['skipped', 'slot-1', 'Carry', 'INVALID_COMPLETION'],
] as const)('rejects %s sets for %s / %s with %s', (status, exerciseId, exerciseName, code) => {
  const complete: CommandInput = {
    action: 'workout.complete',
    id,
    expectedRevision: 1,
    values: { status, performedDate: '2025-03-17' },
    exerciseSets: [{ exerciseId, exerciseName, sets: { reps: [8] } }],
  };
  expect(() => applyCommands(state, [complete], { actor: 'agent' })).toThrowError(
    expect.objectContaining({ code }),
  );
});

it('edits performed reps independently, supports unknown counts, and clears only a named exercise', () => {
  const initial = recorded();
  const form = new FormData();
  form.set('per-side-slot-1', 'on');
  form.set('reps-slot-1', '');
  expect(() => strengthSetEdits(form, initial.workouts[0]!)).toThrow(/Use \? for an unknown count/);
  form.set('reps-slot-1', '?');
  expect(strengthSetEdits(form, initial.workouts[0]!)[0]?.sets).toEqual({
    reps: [null],
    perSide: true,
  });
  form.set('reps-slot-1', '8, ?, 6');
  const entered = strengthSetEdits(form, initial.workouts[0]!);
  expect(entered).toEqual([
    {
      exerciseId: carry.exerciseId,
      exerciseName: carry.exerciseName,
      sets: { reps: [8, null, 6], perSide: true },
    },
  ]);
  const complete = {
    action: 'workout.complete' as const,
    id,
    expectedRevision: 2,
    values: { status: 'completed' as const, performedDate: '2025-03-17' },
    exerciseSets: entered,
  };
  const saved = applyCommands(initial, [complete], { actor: 'owner' }).state;
  expect(saved.workouts[0]!.completion?.strengthLoads).toEqual(
    initial.workouts[0]!.completion?.strengthLoads,
  );
  expect(strengthSetEdits(form, saved.workouts[0]!)).toEqual([]);
  const corrected = applyCommands(
    saved,
    [{ ...complete, expectedRevision: 3, exerciseSets: [{ ...entered[0]!, sets: { reps: [7] } }] }],
    { actor: 'agent' },
  ).state.workouts[0]!;
  expect(corrected.completion?.strengthSets?.['slot-1']).toMatchObject({
    reps: [7],
    perSide: true,
  });
  form.set('reps-slot-1', '');
  expect(() => strengthSetEdits(form, corrected)).toThrow(/uncheck per-side counting to clear/);
  form.delete('per-side-slot-1');
  form.set('reps-slot-1', '7');
  expect(strengthSetEdits(form, corrected)[0]?.sets).toEqual({ reps: [7], perSide: false });
  form.set('reps-slot-1', '');
  expect(strengthSetEdits(form, corrected)[0]).toEqual({
    exerciseId: carry.exerciseId,
    exerciseName: carry.exerciseName,
    sets: null,
  });
  form.set('reps-slot-1', '7, nope');
  expect(() => strengthSetEdits(form, corrected)).toThrow(/one rep count per set/);
});

describe('recorded strength loads', () => {
  it('patches just the named row, accepts an explicit clear and preserves known zero', () => {
    const updated = applyCommands(recorded(), [log([{ ...carry, load: null }], 2)], {
      actor: 'agent',
    }).state;
    expect(updated.workouts[0]!.completion?.strengthLoads).toEqual({
      'slot-3': { exerciseName: 'Step-up', weightKg: 0 },
    });
    const cleared = applyCommands(updated, [log([{ ...step, load: null }], 3)], {
      actor: 'owner',
    }).state;
    expect(cleared.workouts[0]!.completion?.strengthLoads).toBeUndefined();
  });
  it('checks status, row, name and duplicate or negative inputs atomically', () => {
    for (const loads of [
      [carry, carry],
      [carry, { ...step, exerciseName: 'Carry' }],
      [{ ...step, exerciseId: 'slot-4' }],
      [{ ...carry, load: { weightKg: -1 } }],
    ])
      expect(() => applyCommands(state, [log(loads)], { actor: 'agent' })).toThrow();
    for (const completion of [
      null,
      { ...state.workouts[0]!.completion!, status: 'skipped' as const },
    ]) {
      const input = { ...state, workouts: [{ ...state.workouts[0]!, completion }] };
      expect(() => applyCommands(input, [log([carry])], { actor: 'agent' })).toThrow(
        /completed or partial/,
      );
    }
    expect(state.workouts[0]!.revision).toBe(1);
  });
  it('keeps logged row identity across reordering, removal and a same-named replacement', () => {
    const changed = applyCommands(
      recorded(),
      [
        {
          action: 'workout.update',
          id,
          expectedRevision: 2,
          values: {
            exercises: [
              { id: 'slot-3', name: 'Step-up' },
              { id: 'slot-2', name: 'Step-up' },
              { id: '00000000-0000-4000-8000-000000000002', name: 'Carry' },
            ],
          },
        },
      ],
      { actor: 'owner' },
    ).state;
    const rows = strengthLogRows(changed.workouts[0]!);
    expect(rows.map((row) => [row.name, row.load?.weightKg, Boolean(row.exercise)])).toEqual([
      ['Step-up', 0, true],
      ['Step-up', undefined, true],
      ['Carry', undefined, true],
      ['Carry', 16, false],
    ]);
    const corrected = applyCommands(changed, [log([{ ...carry, load: null }], 3)], {
      actor: 'owner',
    }).state;
    expect(strengthLogRows(corrected.workouts[0]!)).toHaveLength(3);
    const legacy = applyCommands(
      recorded(),
      [
        {
          action: 'workout.update',
          id,
          expectedRevision: 2,
          values: {
            exercises: [{ name: 'New exercise' }, { name: 'Carry' }],
          },
        },
      ],
      { actor: 'owner' },
    ).state;
    expect(strengthLogRows(legacy.workouts[0]!).map((row) => row.load?.weightKg)).toEqual([
      undefined,
      16,
      0,
    ]);
  });
  it('keeps logged weights on the original rows when a legacy prescription edit has ambiguous names', () => {
    const original = recorded();
    const changed = applyCommands(
      original,
      [
        {
          action: 'workout.update',
          id,
          expectedRevision: 2,
          values: {
            exercises: [
              { name: 'Step-up', sets: 2 },
              { name: 'Carry', sets: 2 },
              { name: 'Carry', sets: 3 },
            ],
          },
        },
      ],
      { actor: 'owner' },
    ).state.workouts[0]!;
    const rows = strengthLogRows(changed);
    const prescribed = rows.filter((row) => row.exercise);
    expect(prescribed.map((row) => row.name)).toEqual(['Step-up', 'Carry', 'Carry']);
    for (const row of prescribed) {
      expect(['slot-1', 'slot-2', 'slot-3']).not.toContain(row.id);
      expect(row.load).toBeUndefined();
    }
    expect(
      rows.filter((row) => !row.exercise).map((row) => [row.id, row.name, row.load?.weightKg]),
    ).toEqual([
      ['slot-1', 'Carry', 16],
      ['slot-3', 'Step-up', 0],
    ]);
  });
  it('preserves stored precision when the athlete edits equipment in imperial units', () => {
    const fields = new FormData();
    fields.set('weight-slot-1', '35.274');
    fields.set('equipment-slot-1', 'Pair of kettlebells');
    expect(strengthLoadEdits(fields, recorded().workouts[0]!, true)).toEqual([
      { ...carry, load: { weightKg: 16, equipment: 'Pair of kettlebells' } },
    ]);
  });
  it('keeps loads through a manual completion edit and clears them for a skipped session or a duplicate', () => {
    const updated = applyCommands(
      recorded(),
      [
        {
          action: 'workout.complete',
          id,
          expectedRevision: 2,
          values: { status: 'completed', performedDate: '2025-03-17', rpe: 7 },
        },
      ],
      { actor: 'owner' },
    ).state;
    expect(updated.workouts[0]!.completion?.strengthLoads?.['slot-1']?.weightKg).toBe(16);
    const result = applyCommands(
      updated,
      [
        {
          action: 'workout.duplicate',
          id,
          expectedRevision: 3,
          values: { schedule: { kind: 'independent', date: '2025-03-24' } },
        },
        {
          action: 'workout.complete',
          id,
          expectedRevision: 3,
          values: { status: 'skipped', performedDate: '2025-03-17' },
        },
      ],
      { actor: 'owner' },
    ).state;
    expect(result.workouts[0]!.completion).toMatchObject({ status: 'skipped' });
    expect(result.workouts[0]!.completion?.strengthLoads).toBeUndefined();
    expect(result.workouts[1]!.completion).toBeNull();
  });
});

it('shows precise item weight and set identity changes even when rounded labels coincide', () => {
  const first = '05330000-0000-4000-8000-000000000001',
    second = '05330000-0000-4000-8000-000000000002';
  function session(setId: string, unitWeightKg: number) {
    const workout = structuredClone(state.workouts[0]!);
    workout.completion!.strengthSets = {
      'slot-1': {
        exerciseName: 'Carry',
        reps: [8],
        details: [
          {
            id: setId,
            loadKind: 'external',
            equipment: [{ equipmentId: 'dumbbells', unitWeightKg, quantity: 2 }],
          },
        ],
      },
    };
    return workout;
  }
  const diff = (id: string, kg: number) =>
    strengthLoadChanges(session(first, 6), session(id, kg), false, 'strengthSets');
  expect(diff(first, 6)).toEqual([]);
  expect(diff(first, 6.0001)).toMatchObject([
    {
      before: expect.stringContaining('2 × 6 kg'),
      after: expect.stringContaining('2 × 6.0001 kg'),
    },
  ]);
  expect(diff(second, 6)).toMatchObject([
    { before: expect.stringContaining(first), after: expect.stringContaining(second) },
  ]);
});
