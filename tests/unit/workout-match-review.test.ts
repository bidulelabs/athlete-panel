import { expect, it } from 'vitest';
import {
  type ProposalDetails,
  type ProposalReview,
  type WorkoutMatchChoice,
} from '@athlete-panel/contracts';
import {
  matchEdits,
  matchesReview,
  matchScope,
} from '../../plugins/agent-bridge/workout-match-review';
import { reviewGarminMatches } from '../../plugins/training/garmin-matches';
import { garminMatchFixture, running } from '../fixtures/garmin-matches';

const { steady, river, town, evidence, target, jog } = garminMatchFixture();
const details: ProposalDetails = {
  id: steady.id,
  digest: 'a'.repeat(64),
  status: 'pending',
  workoutMatches: true,
  summary: 'Review the run',
  createdAt: '2026-10-12T10:00:00Z',
  warnings: [],
  changes: [
    { entity: 'workout', id: steady.id, before: steady, after: { ...steady, ...running } },
    { entity: 'workout', id: jog.id, before: jog, after: { ...jog, durationSeconds: 1200 } },
  ],
  reviewActions: [
    { kind: 'sportCorrection', changeIndex: 0, reasonShared: true },
    { kind: 'change', changeIndex: 1 },
  ],
};
const link = {
  ...target(steady),
  kind: 'link' as const,
  activityId: river.id,
  activityRevision: river.revision,
  finalSport: running,
};

function preview(choices: WorkoutMatchChoice[]): ProposalReview {
  const match = reviewGarminMatches(
    evidence,
    [{ ...target(steady), finalSport: running }],
    choices,
  );
  const { kind: _, ...identity } = link;
  return {
    id: details.id,
    expiresAt: '2026-10-19T10:00:00Z',
    applicability: 'ready',
    conflicts: [],
    contextChanges: [],
    currentContextDigest: 'c'.repeat(64),
    workoutMatches: {
      rows: match.rows.map((row) => ({ ...row, expectedActivityRevision: null })),
      weeks: [],
      actions: match.rows[0].selected
        ? [{ ...identity, action: 'workout.link', expectedActivityRevision: null }]
        : [],
      ready: !!match.decisions,
      proof: match.decisions ? 'checked-selection' : undefined,
    },
  };
}

it('counts only checked links alongside fixed edits and preserves explicit skips', () => {
  const edits = matchEdits(details)!;
  const skip: WorkoutMatchChoice = { kind: 'skip', ...target(steady) };
  for (const [choices, count] of [
    [[], 2],
    [[link], 3],
    [[skip], 2],
  ] as const) {
    const review = preview([...choices]);
    expect(matchesReview(details.id, review, [...choices])).toBe(true);
    expect(matchScope(edits, review.workoutMatches).count).toBe(count);
  }
  expect(matchEdits({ ...details, reviewActions: undefined })).toBeNull();
  for (const action of [
    { kind: 'activityLink', changeIndex: 0 },
    { kind: 'change', changeIndex: 2 },
    { kind: 'change', changeIndex: 0 },
  ] as const)
    expect(
      matchEdits({ ...details, reviewActions: [details.reviewActions![0], action] }),
    ).toBeNull();
});

it('blocks mismatched proposals, automatic substitutions, stale decisions and duplicate links', () => {
  const review = preview([link]);
  expect(matchesReview(jog.id, review, [link])).toBe(false);
  for (const choices of [
    [],
    [{ ...link, activityId: town.id }],
    [{ ...link, activityRevision: link.activityRevision + 1 }],
    [{ ...link, expectedRevision: link.expectedRevision + 1 }],
    [{ ...link, finalSport: { ...running, sportSubgroup: 'trail_running' } }],
    [{ ...target(steady), kind: 'skip' as const }],
    [link, link],
  ])
    expect(matchesReview(details.id, review, choices)).toBe(false);
  const incomplete = preview([link]);
  delete incomplete.workoutMatches!.proof;
  expect(matchesReview(details.id, incomplete, [link])).toBe(false);
  const actions = review.workoutMatches!.actions;
  actions.push(actions[0]);
  expect(matchesReview(details.id, review, [link])).toBe(false);
  actions.pop();
  actions[0].activityId = town.id;
  expect(matchesReview(details.id, review, [link])).toBe(false);
  actions.pop();
  expect(matchesReview(details.id, review, [link])).toBe(false);
});
