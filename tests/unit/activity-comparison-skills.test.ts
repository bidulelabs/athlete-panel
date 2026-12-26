import { readFile } from 'node:fs/promises';
import { expect, it } from 'vitest';

for (const folder of ['.agents', '.claude']) {
  it(
    folder + ' guides a scoped three-repeat comparison and separates a requested draft',
    async () => {
      const read = (skill: string) =>
        readFile(folder + '/skills/athlete-panel-training-' + skill + '/SKILL.md', 'utf8');
      const planning = (await read('planning'))
        .split('## Comparing recorded activities')[1]!
        .split('##')[0]!;
      for (const phrase of [
        'history.activityComparisons',
        'activity-comparison-options',
        'activity-comparison --file',
        'baselineId',
        'ownerPath',
        'exclusions',
        'Only on request',
        'activityEvidence',
        'history.benchmarks.results',
        'baseline first',
        'protocolRevision',
        'benchmark.schedule',
        'propose --check',
        'owner review',
        'Refresh stale evidence',
      ])
        expect(planning).toContain(phrase);
      const coaching = await read('coaching');
      expect(coaching).toContain('sensor coverage and device changes');
      expect(coaching).toContain('ambiguous loops');
      expect(coaching).toContain('660 s elapsed');
      expect(coaching).toContain('If effort is unknown');
    },
  );
}

for (const folder of ['.agents', '.claude']) {
  it(
    folder + ' distinguishes approved start evidence, gaps and a separately requested correction',
    async () => {
      const base = folder + '/skills/athlete-panel-training-';
      for (const name of ['coaching', 'planning'])
        expect(await readFile(base + name + '/SKILL.md', 'utf8')).toContain(
          '../../../.agents/skills/athlete-panel-training-coaching/references/effort-conditions.md',
        );
      const text = await readFile(
        '.agents/skills/athlete-panel-training-coaching/references/effort-conditions.md',
        'utf8',
      );
      for (const phrase of [
        'history.conditions.read',
        'history.activityComparisons',
        'effort-conditions --file',
        '"source":"ambient"',
        '2 of 3',
        'gaps',
        'ownerPath',
        'restricted',
        'history.conditions.propose',
        'conditions.report',
        'propose --check',
        'owner review',
        'Refresh stale evidence',
        'activityEvidence',
      ])
        expect(text).toContain(phrase);
    },
  );
}
