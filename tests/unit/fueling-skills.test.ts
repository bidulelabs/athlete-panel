import { readFile } from 'node:fs/promises';
import { it, expect } from 'vitest';
it.each(['.agents', '.claude'])(
  '%s covers the warm-run question before an authorized rehearsal',
  async (folder) => {
    const guide = '../../../.agents/skills/athlete-panel-training-coaching/references/fueling.md';
    for (const skill of ['planning', 'coaching'])
      expect(
        await readFile(folder + '/skills/athlete-panel-training-' + skill + '/SKILL.md', 'utf8'),
      ).toContain(guide);
    const text = await readFile(guide.slice(9), 'utf8');
    for (const phrase of [
      'fueling-review --file',
      'includeRehearsals',
      'raceIntake.read',
      'conditions.read',
      '30 g/h',
      '450 ml/h',
      '37.5 g/h',
      'untested hypothesis',
      'Never infer causation',
      'Only on request',
      'fuelingEvidence',
      'allowNutritionChanges',
      'separate review',
      'propose --check',
      'owner review',
      'Refresh stale evidence',
    ])
      expect(text).toContain(phrase);
  },
);
