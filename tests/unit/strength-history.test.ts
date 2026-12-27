import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import {
  recordedSetsSchema,
  completionSchema,
  type StrengthExercise,
  type RecordedSets,
} from '@athlete-panel/contracts';
import {
  comparableStrength,
  performedSets,
  strengthTarget,
  strengthScanLimit,
} from '../../plugins/training/strength-comparison';
import { sessionLabel } from '../../plugins/training/strength-display';

const day = '2025-01-21';
const exercise = {
  name: 'Split squat',
  movementId: 'split',
  variant: 'front foot elevated',
  perSide: true,
};
function recorded(sets: RecordedSets, other = {}, extra = {}) {
  const id = randomUUID();
  return {
    id,
    revision: 7,
    completion: completionSchema.parse({
      status: 'partial',
      performedDate: day,
      source: 'garmin',
      activityId: randomUUID(),
      reason: 'Test',
      strengthSets: {
        'slot-2': {
          ...sets,
          exerciseName: 'Different display name',
          movementId: exercise.movementId,
          variant: exercise.variant,
          ...other,
        },
        ...extra,
      },
    }),
  };
}
const compare = (ex: StrengthExercise, ...rows: ReturnType<typeof recorded>[]) =>
  comparableStrength(rows, { target: strengthTarget(ex) }, null, day, false);
const pair = [{ equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 6 }];
const detail = { id: randomUUID(), loadKind: 'external' as const, equipment: pair };
const logged = {
  reps: [9, null],
  perSide: true,
  details: [detail, { ...detail, id: randomUUID() }],
};

it('uses a stable movement key despite a different display name, records source, units and unknown counts', () => {
  const row = recorded(logged);
  const [s] = compare({ ...exercise, equipment: pair }, row).sessions;
  expect(s).toMatchObject({
    workoutId: row.id,
    revision: 7,
    exerciseId: 'slot-2',
    source: 'garmin',
    status: 'partial',
    sets: [{ setId: detail.id, totalKg: 12, reps: 9 }, { reps: null }],
  });
  expect(sessionLabel(s!, false)).toBe('9, ? reps per side · 2 × 6 kg dumbbells · 12 kg total');
  expect(sessionLabel(s!, true)).toContain('26.455 lb total');
  expect(s?.ownerPath).toContain(row.id);
  expect(s).not.toHaveProperty('feedback');
});
it('excludes a variant, an ambiguous duplicate, a single implement and different counting', () => {
  const same = {
    ...logged,
    exerciseName: exercise.name,
    movementId: exercise.movementId,
    variant: exercise.variant,
  };
  const other = recorded(logged, { variant: 'rear foot elevated' });
  const repeated = recorded(logged, {}, { 'slot-3': same });
  const single = recorded({
    reps: [9],
    perSide: true,
    details: [{ ...detail, equipment: [{ ...pair[0]!, quantity: 1 }] }],
  });
  const bilateral = recorded({ ...logged, perSide: false });
  const result = compare({ ...exercise, equipment: pair }, other, repeated, single, bilateral);
  expect(result.sessions).toEqual([]);
  expect(result.excluded.map((r) => r.reason)).toEqual([
    expect.stringMatching(/variant/),
    expect.stringMatching(/Ambiguous/),
    expect.stringMatching(/quantity/),
    expect.stringMatching(/side/),
  ]);
});
it('retains the original position of each compatible set under mixed loading', () => {
  const row = recorded({
    ...logged,
    details: [
      { ...detail, loadKind: 'assisted', equipment: [], assistanceKg: 5 },
      logged.details[1]!,
    ],
  });
  const [s] = compare({ ...exercise, equipment: pair }, row).sessions;
  expect(s?.sets).toMatchObject([{ position: 2, reps: null, totalKg: 12 }]);
});
it('keeps assistance out of load and rep comparisons, and seconds out of reps', () => {
  const assist = recorded({
    reps: [4],
    perSide: true,
    details: [{ id: randomUUID(), loadKind: 'assisted', assistanceKg: 6 }],
  });
  const hold = recorded({
    reps: [null],
    perSide: true,
    measure: 'hold',
    details: [{ id: randomUUID(), loadKind: 'bodyweight', durationSeconds: 40 }],
  });
  expect(compare(exercise, assist, hold).sessions).toHaveLength(0);
  const assisted = compare({ ...exercise, loadKind: 'assisted' }, assist, assist);
  expect(assisted.sessions[0]?.sets[0]).toMatchObject({ totalKg: null, assistanceKg: 6 });
  expect(assisted.changes).toEqual([]);
  const timed = compare({ ...exercise, repetitions: '45 s' }, hold).sessions[0]!;
  expect(timed.sets[0]).toMatchObject({ durationSeconds: 40, reps: null, totalKg: 0 });
  expect(sessionLabel(timed, false)).toBe('40 s per side · Bodyweight');
});
it('never fills in missing values or parses legacy equipment from prose', () => {
  expect(performedSets({ reps: [null] })[0]).toMatchObject({
    reps: null,
    loadKind: 'unknown',
    totalKg: null,
    durationSeconds: null,
  });
  const row = recorded({ reps: [5], perSide: true });
  row.completion.strengthLoads = {
    'slot-2': { exerciseName: exercise.name, weightKg: 12, equipment: '2 x 6 kg' },
  };
  expect(compare(exercise, row).excluded[0]?.reason).toMatch(/Unverified/);
});
it('limits scanned candidates even when they are all incompatible', () => {
  const rows = Array.from({ length: strengthScanLimit + 1 }, () => recorded(logged));
  const result = compare(exercise, ...rows);
  expect(result.excluded).toHaveLength(strengthScanLimit);
  expect(result.next?.workoutId).toBe(rows[strengthScanLimit - 1]!.id);
});
it('validates detail count, unique IDs, load semantics and units', () => {
  for (const bad of [
    { ...logged, measure: 'hold' },
    { ...logged, details: [detail] },
    { ...logged, details: [detail, detail] },
    ...[
      { weightKg: 6 },
      { assistanceKg: 6 },
      { durationSeconds: 60 },
      { loadKind: 'bodyweight' },
      { loadKind: 'assisted' },
    ].map((patch) => ({ reps: [9], details: [{ ...detail, ...patch }] })),
  ])
    expect(recordedSetsSchema.safeParse(bad).success).toBe(false);
});
