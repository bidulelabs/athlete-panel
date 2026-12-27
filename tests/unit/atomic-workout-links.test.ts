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
