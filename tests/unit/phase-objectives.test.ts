import { it, expect } from 'vitest';
import { objectiveValuesSchema, phaseObjectiveViewSchema } from '@athlete-panel/contracts';
import {
  objectiveDeltaLabel,
  objectiveTarget,
  objectiveView,
} from '../../plugins/training/objective-view';
import { hillGap, hillObjective } from '../fixtures/phase-objectives';
const read = (measure = hillObjective.measure) =>
  phaseObjectiveViewSchema.parse(objectiveView({ ...hillObjective, measure }, '/plans'));

it('exposes an immutable evaluator input with a signed point change and inclusive window', () => {
  const view = read();
  expect(view).toMatchObject({
    objective: {
      id: hillObjective.id,
      revision: 1,
      phaseId: hillObjective.phaseId,
      startDate: hillGap.startDate,
      reviewFrom: hillGap.reviewFrom,
      reviewDate: hillGap.reviewDate,
      measure: { direction: 'lower' },
    },
    evidenceStatus: 'reported',
    delta: { value: -4, unit: 'percentage points' },
  });
  expect(objectiveDeltaLabel(view.delta)).toBe('−4 percentage points');
  expect(objectiveTarget(view.objective.measure)).toBe('≤8%');
  expect(read({ ...hillGap.measure, baseline: 0 }).delta?.value).toBe(8);
});
it('keeps qualitative and unknown baselines separate, and validates ranges and review dates', () => {
  expect(read({ kind: 'qualitative', check: 'No fading on the final climb' })).toMatchObject({
    delta: null,
    evidenceStatus: 'qualitative',
  });
  expect(read({ ...hillGap.measure, baseline: null })).toMatchObject({
    delta: null,
    evidenceStatus: 'awaiting-measurement',
  });
  const range = { ...hillGap.measure, direction: 'range' as const, upper: 10 };
  expect(read(range).delta?.value).toBe(-2);
  expect(read({ ...range, baseline: 9 }).delta?.value).toBe(0);
  expect(
    objectiveValuesSchema.safeParse({ ...hillGap, measure: { ...range, upper: 6 } }).success,
  ).toBe(false);
  expect(objectiveValuesSchema.safeParse({ ...hillGap, reviewFrom: '2027-02-01' }).success).toBe(
    false,
  );
});

it('guides a four-week hill request through a separate scoped proposal in both adapters', async () => {
  const { readFile } = await import('node:fs/promises');
  const { agentProposalCommandsSchema } = await import('@athlete-panel/contracts');
  const ref = 'athlete-panel-training-coaching/references/phase-objectives.md';
  const guide = await readFile('.agents/skills/' + ref, 'utf8');
  for (const term of [
    'four weeks',
    'four percentage points',
    'qualitative',
    'awaiting measurement',
    'saves nothing',
    'allowPhaseChanges',
    'benchmark.schedule',
    'Only the owner',
  ])
    expect(guide).toContain(term);
  for (const root of ['.agents', '.claude']) {
    const plan = await readFile(root + '/skills/athlete-panel-training-planning/SKILL.md', 'utf8');
    for (const term of [
      ref,
      'planning.objectives.read',
      'planning.objectives.propose',
      'pnpm agent objectives',
      'expectedPhaseRevision',
      'contextDigest',
      'objective.retire',
      'objective.revise',
      'objective.create',
      'propose --check',
    ])
      expect(plan).toContain(term);
    expect(
      await readFile(root + '/skills/athlete-panel-training-coaching/SKILL.md', 'utf8'),
    ).toContain(ref);
  }
  expect(
    agentProposalCommandsSchema.safeParse([
      {
        action: 'objective.create',
        id: hillObjective.id,
        phaseId: hillObjective.phaseId,
        expectedPhaseRevision: 1,
        contextDigest: 'a'.repeat(64),
        values: hillGap,
      },
    ]).success,
  ).toBe(true);
});
