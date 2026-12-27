import { expect, it } from 'vitest';
import { type StoredAgentCommand } from '@athlete-panel/contracts';
import { applyCommands, previewOwnerWorkoutLinks } from '../../plugins/training/public/server';
import { atomicWorkoutLinks } from '../fixtures/atomic-workout-links';

it('applies authorized edits and only the selected recording with one original revision per workout', () => {
  const { state, steady, recovery, river, commands, link } = atomicWorkoutLinks();
  const original = structuredClone(state);
  const result = previewOwnerWorkoutLinks(state, [link], commands);
  expect(previewOwnerWorkoutLinks(state, [link], [...commands].reverse())).toEqual(result);
  expect(state).toEqual(original);
  expect(result.state.activities).toEqual(original.activities);
  expect(result.changes).toHaveLength(2);
  expect(result.changes.find((c) => c.id === recovery.id)).toMatchObject({
    before: recovery,
    after: { durationSeconds: 1800, revision: recovery.revision + 1 },
  });
  expect(result.changes.find((c) => c.id === steady.id)).toMatchObject({
    before: steady,
    after: {
      revision: steady.revision + 1,
      sportSubgroup: null,
      completion: {
        status: 'partial',
        reason: steady.completion!.reason,
        rpe: steady.completion!.rpe,
        notes: steady.completion!.notes,
        feedback: steady.completion!.feedback,
        activityId: river.id,
        durationSeconds: 2520,
        distanceMeters: river.distanceMeters,
      },
    },
  });
  expect(result).toEqual(
    applyCommands(
      state,
      [
        ...commands,
        {
          action: 'workout.link',
          id: steady.id,
          expectedRevision: steady.revision,
          activityId: river.id,
        },
      ],
      { actor: 'owner' },
    ),
  );
});

it('retains the independent edits on skip and preserves standalone behavior', () => {
  const { state, easy, canal, commands, link } = atomicWorkoutLinks();
  expect(previewOwnerWorkoutLinks(state, [], commands)).toEqual(
    applyCommands(state, commands, { actor: 'agent' }),
  );
  expect(previewOwnerWorkoutLinks(state, [])).toEqual({ state, changes: [] });
  const selected = { ...link, workoutId: easy.id, activityId: canal.id };
  expect(previewOwnerWorkoutLinks(state, [selected])).toEqual(
    applyCommands(
      state,
      [
        {
          action: 'workout.link',
          id: easy.id,
          expectedRevision: easy.revision,
          activityId: canal.id,
        },
      ],
      { actor: 'owner' },
    ),
  );
});

it('can preview either run from the same manual log without retaining a previous selection', () => {
  const { state, link, town, river, steady, commands } = atomicWorkoutLinks();
  for (const activity of [town, river]) {
    const selection = { ...link, activityId: activity.id, activityRevision: activity.revision };
    const { state: preview } = previewOwnerWorkoutLinks(state, [selection], commands);
    expect(preview.workouts.find((w) => w.id === steady.id)?.completion).toMatchObject({
      activityId: activity.id,
      durationSeconds: activity.durationSeconds,
      reason: 'Shortened for a meeting',
    });
  }
  expect(steady.completion?.activityId).toBeNull();
  expect(steady.completion?.durationSeconds).toBe(2400);
});

it('keeps owner authority away from agent commands and refuses unsupported edits', () => {
  const { state, steady, correction, link, easy, update } = atomicWorkoutLinks();
  const raw = {
    action: 'workout.link',
    id: steady.id,
    expectedRevision: steady.revision,
    activityId: link.activityId,
  };
  expect(() =>
    previewOwnerWorkoutLinks(state, [link], [correction, raw as StoredAgentCommand]),
  ).toThrow(/Only sport corrections/);
  expect(() =>
    previewOwnerWorkoutLinks(
      state,
      [],
      [{ action: 'workout.delete', id: update.id, expectedRevision: update.expectedRevision }],
    ),
  ).toThrow(/Only sport corrections/);
  expect(() =>
    previewOwnerWorkoutLinks(
      state,
      [link],
      [correction, { ...update, id: easy.id, expectedRevision: easy.revision }],
    ),
  ).toThrow(/pending workout/);
  const unsafe = { ...update, values: { ...update.values, completion: steady.completion } };
  expect(() => previewOwnerWorkoutLinks(state, [link], [correction, unsafe])).toThrow();
  const injected = { ...link, values: { notes: 'Replace notes' } };
  expect(() => previewOwnerWorkoutLinks(state, [injected], [correction])).toThrow(/selected links/);
});

it('rejects duplicate, stale and incompatible choices instead of accepting a partial batch', () => {
  const { state, link, commands, canal } = atomicWorkoutLinks();
  const before = structuredClone(state);
  for (const choices of [
    [link, link],
    [{ ...link, expectedRevision: link.expectedRevision + 1 }],
    [{ ...link, activityRevision: link.activityRevision + 1 }],
    [{ ...link, expectedActivityRevision: 1 }],
    [{ ...link, activityId: canal.id }],
    [{ ...link, finalSport: { sport: 'cycling', sportSubgroup: null } }],
  ])
    expect(() => previewOwnerWorkoutLinks(state, choices, commands)).toThrow();
  expect(() => previewOwnerWorkoutLinks(state, [link])).toThrow();
  expect(state).toEqual(before);
});

it('rejects a second claim on the same activity even with two different workout IDs', () => {
  const { state, link, commands, jog, river } = atomicWorkoutLinks();
  jog.schedule = { kind: 'independent', date: river.localDate };
  const second = { ...link, workoutId: jog.id, expectedRevision: jog.revision };
  const before = structuredClone(state);
  expect(() => previewOwnerWorkoutLinks(state, [link, second], commands)).toThrow(/already linked/);
  expect(state).toEqual(before);
});

it('does not use a pending prescription edit to supply the final sport or override a selected workout', () => {
  const { state, link, jog, update, park } = atomicWorkoutLinks();
  const edit = { ...update, id: jog.id, expectedRevision: jog.revision };
  const selected = {
    ...link,
    workoutId: jog.id,
    expectedRevision: jog.revision,
    activityId: park.id,
  };
  expect(() => previewOwnerWorkoutLinks(state, [selected], [edit])).toThrow(
    /Review the workout and recording/,
  );
  expect(() => previewOwnerWorkoutLinks(state, [], [update, update])).toThrow(
    /one edit per workout/,
  );
});

it('refuses unsupported recording sources, unresolved sports and changes outside the selected workouts', () => {
  const { state, link, commands, river, easy } = atomicWorkoutLinks();
  river.provider = 'apple-health';
  expect(() => previewOwnerWorkoutLinks(state, [link], commands)).toThrow(
    /Review the workout and recording/,
  );
  river.provider = 'garmin';
  river.sportResolution = 'unresolved';
  expect(() => previewOwnerWorkoutLinks(state, [link], commands)).toThrow(/same sport group/);
  river.sportResolution = 'resolved';
  easy.order = 4;
  expect(() => previewOwnerWorkoutLinks(state, [link], commands)).toThrow(/workout order/);
  expect(easy.order).toBe(4);
});

it('does not silently reorder the recovery workout during a duration edit', () => {
  const { state, link, commands, recovery } = atomicWorkoutLinks();
  recovery.order = 4;
  expect(() => previewOwnerWorkoutLinks(state, [link], commands)).toThrow(/workout order/);
  expect(recovery.order).toBe(4);
});

it('preserves the agent guard on benchmark attempts even when the owner selects the link', () => {
  const { state, link, commands, steady } = atomicWorkoutLinks();
  state.benchmarks.push({
    id: '00000558-0000-4000-8000-000000000051',
    revision: 1,
    name: 'Running test',
    sport: 'running',
    protocols: [
      {
        metric: 'climbTime',
        unit: 's',
        timing: 'elapsed',
        direction: 'lower',
        distanceMeters: 1000,
        confirmation: 'same climb',
      },
    ],
    links: [
      {
        attemptId: '00000558-0000-4000-8000-000000000052',
        protocolVersion: 1,
        source: { workoutId: steady.id },
      },
    ],
  });
  expect(() => previewOwnerWorkoutLinks(state, [link], commands)).toThrow(/tracked workout/);
});
