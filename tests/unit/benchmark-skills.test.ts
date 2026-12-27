import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import { agentProposalCommandsSchema } from '@athlete-panel/contracts';

it('keeps the monthly climb workflow grounded in cited attempts, confirmed matches and separate proposals', async () => {
  for (const root of ['.agents', '.claude']) {
    const read = (skill: string) =>
      readFile(root + '/skills/athlete-panel-training-' + skill + '/SKILL.md', 'utf8');
    const plan = await read('planning');
    const guide = plan.split('## Repeatable benchmarks')[1]?.split('\n## ')[0];
    for (const term of [
      'history.benchmarks',
      'includePerformedExercises',
      'pnpm agent benchmarks',
      'protocolVersion',
      'ownerPath',
      'improved',
      'timer time for elapsed time',
      'sourceRevision',
      'contextDigest',
      'confirmedClimb',
      'benchmark.define',
      'benchmark.revise',
      'benchmark.attach',
      'benchmark.detach',
      'benchmark.schedule',
      'planning rights',
      'pnpm agent propose --check',
      'separate authorized decision',
    ])
      expect(guide).toContain(term);
    const coaching = await read('coaching');
    for (const term of ['eligible results', 'climb direction', 'retest', 'FTP estimate'])
      expect(coaching).toContain(term);
  }
  expect(
    agentProposalCommandsSchema.safeParse([
      {
        action: 'benchmark.schedule',
        id: randomUUID(),
        expectedRevision: 2,
        tests: ['2098-01-03', '2098-02-03'].map((date) => ({
          date,
          workoutId: randomUUID(),
          attemptId: randomUUID(),
        })),
      },
    ]).success,
  ).toBe(true);
});
