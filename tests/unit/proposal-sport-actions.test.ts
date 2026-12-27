import { expect, it } from 'vitest';
import { emptyWorkspace, entityChangeSchema, type CommandInput } from '@athlete-panel/contracts';
import { recordedRuns } from '../fixtures/recorded-sport';
import { applyCommands } from '../../plugins/training/engine';
import { logicalReviewActions } from '../../plugins/agent-bridge/review-actions';
import { proposalReviewItems } from '../../plugins/agent-bridge/proposal-approval';
import { describeTypes } from '../../plugins/agent-bridge/proposal-presentation';

const owner = { actor: 'owner' } as const;
const { commands, partialCorrection, activity, pending, link, partial } = recordedRuns();
const initial = applyCommands(
  { ...emptyWorkspace(), activities: [activity] },
  commands,
  owner,
).state;
const correction = { ...partialCorrection, expectedActivityRevision: null };
const update: CommandInput = {
  action: 'workout.update',
  id: pending,
  expectedRevision: 1,
  values: { durationSeconds: 1800 },
};

it('projects three reviewed actions from two writes without adding a revision or coupling command order', () => {
  for (const batch of [
    [correction, link, update],
    [update, link, correction],
  ]) {
    const { changes } = applyCommands(initial, batch, owner);
    expect(changes).toHaveLength(2);
    const actions = logicalReviewActions(batch, changes, initial)!;
    const items = proposalReviewItems(
      entityChangeSchema.array().parse(changes),
      undefined,
      actions,
    );
    expect(items).toHaveLength(3);
    const recorded = items.filter((c) => c.id === partial);
    expect(recorded.map((c) => c.reviewAction.kind)).toEqual(['sportCorrection', 'activityLink']);
    expect(recorded.map((c) => c.after?.revision)).toEqual([2, 2]);
    expect(new Set(items.map((c) => c.reviewIndex)).size).toBe(3);
    expect(describeTypes(items)).toBe('1 sport correction · 1 activity link · 1 workout');
  }
});
it('keeps the existing record-based fallback and refuses a correction with no corresponding write', () => {
  const { changes } = applyCommands(initial, [update], owner);
  expect(logicalReviewActions([update], changes, initial)).toBeUndefined();
  expect(() => logicalReviewActions([correction], changes, initial)).toThrow(/matching change/);
});
