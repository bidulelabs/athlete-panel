import { expect, it } from 'vitest';
import {
  type OutcomeAttempt,
  type PhaseObjective,
  outcomeEvidenceSchema,
  proposalSubmissionSchema,
} from '@athlete-panel/contracts';
import {
  eligibleReportedCompletion,
  evaluateOutcome,
} from '../../plugins/training/outcome-evaluation';
import { objectiveView } from '../../plugins/training/objective-view';
import { hillObjective } from '../fixtures/phase-objectives';
import { block } from '../fixtures/training-outcome';

const attempt = (
  value: number | null,
  date = '2027-01-30',
  exclusion: string | null = null,
): OutcomeAttempt => ({
  value,
  date,
  exclusion,
  coverage: 'Reported',
  ownerPath: '/plans',
  title: 'Hill test',
});
function evaluate(measure: PhaseObjective['measure'], ...attempts: OutcomeAttempt[]) {
  const row = objectiveView({ ...hillObjective, measure }, '/plans');
  return evaluateOutcome(row, '2027-02-01', attempts, 1).summary;
}
const lower = {
  kind: 'measurable',
  direction: 'lower',
  unit: '%',
  baseline: 12,
  target: 8,
} as const;
it('uses the latest comparable attempt, including the end date, never the best one', () => {
  expect(
    evaluate(
      lower,
      attempt(8),
      attempt(9, '2027-01-31'),
      attempt(6, '2027-02-01'),
      attempt(5, '2027-01-30', 'Partial'),
    ),
  ).toMatchObject({
    status: 'progressing',
    actualChange: { value: -3, unit: 'percentage points' },
    remaining: { value: 1, unit: 'percentage point' },
    eligible: 2,
    excluded: 2,
  });
  expect(evaluate(lower, attempt(8, '2027-01-25')).status).toBe('met');
  expect(evaluate(lower, attempt(12)).status).toBe('not met');
  expect(evaluate({ ...lower, baseline: null }, attempt(7)).actualChange).toBeNull();
  expect(evaluate(lower, attempt(0)).status).toBe('met');
  expect(evaluate(lower, attempt(1, '2027-01-24')).status).toBe('insufficient evidence');
});
it('measures distance to either edge, including crossing the entire range', () => {
  const band = { ...lower, direction: 'range', upper: 10 } as const;
  expect(evaluate(band, attempt(11)).status).toBe('progressing');
  expect(evaluate(band, attempt(7)).status).toBe('progressing');
  expect(evaluate(band, attempt(5)).status).toBe('not met');
  expect(evaluate(band, attempt(10)).status).toBe('met');
  expect(evaluate({ ...band, baseline: 0 }, attempt(4)).remaining?.value).toBe(4);
  expect(evaluate({ ...lower, direction: 'higher', baseline: 0 }, attempt(8)).status).toBe('met');
});
it('requires the athlete to answer a qualitative check, never the agent', () => {
  const check = { kind: 'qualitative', check: 'Can I keep a steady rhythm?' } as const;
  expect(evaluate(check, attempt(10)).status).toBe('insufficient evidence');
  expect(evaluate(check, { ...attempt(null), assessment: 'progressing' })).toMatchObject({
    status: 'progressing',
    actualChange: null,
  });
  const fixture = block();
  expect(
    proposalSubmissionSchema.safeParse({
      summary: 'Assessment',
      commands: [fixture.answer(28, { kind: 'assessment', assessment: 'met' })],
      contextDigest: 'a'.repeat(64),
      idempotencyKey: fixture.plan,
    }).success,
  ).toBe(false);
});
it('accepts old evidence without a coverage digest but never a raw scope or malformed digest', () => {
  const prior = { query: block().query, basisDigest: 'a'.repeat(64), digest: 'b'.repeat(64) };
  expect(outcomeEvidenceSchema.parse(prior)).toEqual(prior);
  for (const extra of [{ coverageDigest: 'unknown' }, { scope: { version: 4 } }])
    expect(outcomeEvidenceSchema.safeParse({ ...prior, ...extra }).success).toBe(false);
});
it('guides both assistants through the skipped test, percentage points and a requested retest', async () => {
  const { readFile } = await import('node:fs/promises');
  const ref = 'references/training-outcome.md';
  const guide = await readFile('.agents/skills/athlete-panel-training-coaching/' + ref, 'utf8');
  for (const term of [
    '12% to 9%',
    'three percentage points',
    '16 of 16',
    'insufficient evidence',
    'Only the athlete',
    'reviewFrom',
    'sourceRevision',
    'priorDecisions',
    'allowCoachingDecision',
    'Only the owner',
    'fresh proposal',
    'revocation',
  ])
    expect(guide).toContain(term);
  for (const root of ['.agents', '.claude']) {
    for (const name of ['coaching', 'planning']) {
      const skill = await readFile(
        root + '/skills/athlete-panel-training-' + name + '/SKILL.md',
        'utf8',
      );
      expect(skill).toContain(ref);
      if (name === 'planning')
        for (const term of [
          'pnpm agent training-outcome',
          'outcomeEvidence',
          'weeklyEvidence',
          'propose --check',
        ])
          expect(skill).toContain(term);
    }
  }
});

it('offers only completed workouts after a linked baseline and within the inclusive window through today', () => {
  const linked: PhaseObjective = {
    ...hillObjective,
    source: {
      kind: 'workout',
      date: '2027-01-27',
      title: 'Hill test',
      ownerPath: '/calendar',
      workoutId: hillObjective.id,
      revision: 1,
      sourceRevision: 'a'.repeat(64),
      feedback: false,
    },
  };
  const check = (performedDate: string, today = '2027-02-01', objective = linked) =>
    eligibleReportedCompletion(objective, { status: 'completed', performedDate }, today);
  expect(check('2027-01-25')).toBe(false);
  expect(check('2027-01-27')).toBe(false);
  expect(check('2027-01-28', '2027-01-27')).toBe(false);
  expect(check('2027-01-28', '2027-01-28')).toBe(true);
  expect(check('2027-01-31')).toBe(true);
  expect(check('2027-02-01')).toBe(false);
  expect(check('2027-01-25', '2027-01-25', hillObjective)).toBe(true);
  expect(check('2027-01-24', '2027-01-25', hillObjective)).toBe(false);
  for (const status of ['partial', 'skipped'] as const)
    expect(
      eligibleReportedCompletion(linked, { status, performedDate: '2027-01-29' }, '2027-02-01'),
    ).toBe(false);
  expect(eligibleReportedCompletion(linked, null, '2027-02-01')).toBe(false);
});
