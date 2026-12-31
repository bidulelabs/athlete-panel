import { expect, it } from 'vitest';
import {
  agentCommandSchema,
  commandSchema,
  emptyWorkspace,
  storedAgentCommandSchema,
  type CommandInput,
  type Workout,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { recordedSportConflict, weeklySummary } from '../../plugins/training/public/shared';
import { recordedRuns } from '../fixtures/recorded-sport';

const {
  activity,
  commands,
  link,
  manual,
  partial,
  pending,
  week,
  completedCorrection,
  partialCorrection,
} = recordedRuns();
const corrections = [completedCorrection, partialCorrection];
const owner = { actor: 'owner' } as const;
function initial(linked = true) {
  return applyCommands(
    { ...emptyWorkspace(), activities: [activity] },
    linked ? [...commands, link] : commands,
    owner,
  ).state;
}

it('corrects two recorded workouts without replacing results or reclassifying the imported run', () => {
  const state = initial();
  const before = weeklySummary(state, week);
  const result = applyCommands(state, corrections, owner);
  expect(result.changes).toHaveLength(2);
  for (const w of state.workouts) {
    expect(result.state.workouts.find((x) => x.id === w.id)).toEqual(
      w.id === pending ? w : { ...w, revision: 2, sportSubgroup: null },
    );
  }
  expect(result.state.activities).toEqual(state.activities);
  const after = weeklySummary(result.state, week);
  expect(after.plannedStatus).toEqual({ completed: 1, partial: 1, pending: 0, skipped: 0 });
  expect(after.actual).toEqual(before.actual);
  expect(after.planned).toEqual(before.planned);
  expect(after.actual).toMatchObject({
    sessions: 2,
    durationSeconds: { value: 5220 },
    distanceMeters: { running: { value: 14500 } },
  });
  expect(before.sportBreakdown[1]).toMatchObject({
    sportSubgroup: 'trail_running',
    planned: { sessions: 2, durationSeconds: { value: 6300 } },
    actual: { sessions: 2 },
  });
  expect(after.sportBreakdown[0]).toEqual(before.sportBreakdown[0]);
  expect(after.sportBreakdown[1]).toMatchObject({
    sportSubgroup: 'trail_running',
    planned: { sessions: 0 },
    actual: { sessions: 1, durationSeconds: { value: 2520 }, distanceMeters: { value: 7000 } },
  });
});

it('moves a manual session between sport groups without changing its measured volume', () => {
  const state = initial();
  const before = weeklySummary(state, week);
  const saved = applyCommands(
    state,
    [
      {
        ...completedCorrection,
        values: { sport: 'cycling', sportSubgroup: null },
      },
    ],
    owner,
  );
  const after = weeklySummary(saved.state, week);
  expect(after.actual.durationSeconds).toEqual(before.actual.durationSeconds);
  expect(after.actual.distanceMeters).toMatchObject({
    cycling: { value: 7500 },
    running: { value: 7000 },
  });
  expect(after.sportBreakdown.find((row) => row.sport === 'cycling')).toMatchObject({
    planned: { sessions: 1, durationSeconds: { value: 2700 } },
    actual: { sessions: 1, durationSeconds: { value: 2700 } },
  });
});

it('rejects private or structural input, invalid taxonomy and ordinary prescription changes', () => {
  for (const extra of [
    { notes: '' },
    { reason: '' },
    { completion: null },
    { steps: [] },
    { schedule: {} },
    { sport: 'cycling', sportSubgroup: 'trail_running' },
    { sport: null },
  ])
    expect(
      commandSchema.safeParse({
        ...completedCorrection,
        values: { ...completedCorrection.values, ...extra },
      }).success,
    ).toBe(false);
  for (const schema of [agentCommandSchema, storedAgentCommandSchema])
    expect(schema.parse(completedCorrection)).toEqual(completedCorrection);
  expect(applyCommands(initial(), corrections, { actor: 'agent' })).toEqual(
    applyCommands(initial(), corrections, owner),
  );
  expect(() =>
    applyCommands(
      initial(),
      [
        {
          action: 'workout.update',
          id: manual,
          expectedRevision: 1,
          values: completedCorrection.values,
        },
      ],
      owner,
    ),
  ).toThrow(/Correct sport/);
});

it('preserves the full log and recording when changing only the workout subtype', () => {
  const state = initial();
  const before = state.workouts.find((w) => w.id === partial)!;
  const { state: saved } = applyCommands(
    state,
    [{ ...partialCorrection, values: { sport: 'running', sportSubgroup: 'track_running' } }],
    owner,
  );
  expect(saved.workouts.find((w) => w.id === partial)).toEqual({
    ...before,
    sportSubgroup: 'track_running',
    revision: before.revision + 1,
  });
  expect(saved.activities).toEqual(state.activities);
});

it('blocks skipped, pending, duplicate, destructive and stale changes atomically', () => {
  const state = initial();
  const before = structuredClone(state);
  for (const invalid of [
    { ...completedCorrection, id: pending },
    { ...partialCorrection, expectedRevision: 2 },
    { ...partialCorrection, expectedActivityRevision: 2 },
    { ...partialCorrection, expectedActivityRevision: null },
    { ...partialCorrection, values: { sport: 'cycling', sportSubgroup: null } },
    { ...partialCorrection, values: { sport: 'running', sportSubgroup: 'trail_running' } },
    completedCorrection,
    { action: 'workout.clearCompletion', id: manual, expectedRevision: 1 },
    { action: 'workout.unlink', id: partial, expectedRevision: 1 },
  ] satisfies CommandInput[]) {
    const batch =
      invalid.action === 'workout.unlink'
        ? [...corrections, invalid]
        : [completedCorrection, invalid];
    expect(() => applyCommands(state, batch, owner)).toThrow();
    expect(state).toEqual(before);
  }
  const skipped = applyCommands(
    state,
    [
      {
        action: 'workout.complete',
        id: manual,
        expectedRevision: 1,
        values: { status: 'skipped', performedDate: week },
      },
    ],
    owner,
  );
  expect(() =>
    applyCommands(skipped.state, [{ ...completedCorrection, expectedRevision: 2 }], owner),
  ).toThrow(/completed or partial/);
});

it('keeps strength results and validates the existing repeat structure against the final sport', () => {
  const state = initial();
  const w = state.workouts.find((x) => x.id === manual)!;
  w.exercises = [{ id: 'slot-1', name: 'Calf raise' }];
  w.completion!.strengthSets = { 'slot-1': { exerciseName: 'Calf raise', reps: [10, 9] } };
  w.completion!.strengthLoads = { 'slot-1': { exerciseName: 'Calf raise', weightKg: 12 } };
  const result = applyCommands(state, [completedCorrection], owner);
  expect(result.state.workouts.find((x) => x.id === manual)?.completion).toEqual(w.completion);
  w.sport = 'cycling';
  w.sportSubgroup = null;
  w.steps = [
    {
      kind: 'repeat',
      times: 3,
      steps: [
        {
          kind: 'work',
          durationSeconds: 60,
          distanceMeters: null,
          notes: '',
          target: { kind: 'powerPercentFtp', percent: 90 },
        },
      ],
    },
  ];
  expect(() => applyCommands(state, [completedCorrection], owner)).toThrow(
    /FTP targets require a cycling workout/,
  );
});

it('checks a redacted partial workout against the chosen match and links in either command order', () => {
  const state = initial(false);
  const w = state.workouts.find((x) => x.id === partial)!;
  const redacted: Workout = {
    ...w,
    completion: { ...w.completion!, reason: '', notes: undefined },
  };
  const candidate = { ...activity, sportSubgroup: 'street_running' };
  state.activities = [candidate];
  const correction = { ...partialCorrection, expectedActivityRevision: null };
  expect(recordedSportConflict(redacted, correction.values, candidate)).toBeNull();
  expect(
    recordedSportConflict(redacted, correction.values, {
      ...candidate,
      sportResolution: 'unresolved',
    }),
  ).toMatchObject({ code: 'INVALID_LINK' });
  expect(
    applyCommands(state, [link], owner).state.workouts.find((item) => item.id === partial),
  ).toMatchObject({
    sportSubgroup: 'trail_running',
    completion: { activityId: candidate.id, status: 'partial' },
  });
  const saved = applyCommands(state, [link, correction], owner);
  expect(saved).toEqual(applyCommands(state, [correction, link], owner));
  expect(saved.changes).toHaveLength(1);
  expect(saved.changes[0]).toMatchObject({
    before: { completion: { durationSeconds: 2400, source: 'manual' } },
    after: {
      id: partial,
      revision: 2,
      sportSubgroup: null,
      completion: {
        ...w.completion,
        activityId: activity.id,
        source: 'garmin',
        durationSeconds: 2520,
        distanceMeters: 7000,
      },
    },
  });
});
