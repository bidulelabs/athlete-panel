import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkLocalLinks } from '../../scripts/lib/docs-links';

const coaching = 'athlete-panel-training-coaching';
const planning = 'athlete-panel-training-planning';
const references = resolve('.agents/skills', coaching, 'references');

// Check the links a reader can actually follow from each copy of the skill.
function destinations(file: string, markdown: string) {
  return [...markdown.matchAll(/\]\(([^)#]+)\)/g)].map((match) => resolve(dirname(file), match[1]));
}

const routes: [RegExp, string[]][] = [
  [/before asking/i, ['athlete-assessment']],
  [/injury/i, ['injury-management']],
  [/dose/i, ['progressive-overload']],
  [/strength/i, ['strength-training', 'exercise-selection']],
  [/endurance/i, ['endurance-training']],
  [/block/i, ['periodization']],
  [/before technical validation/i, ['program-review']],
];

describe('adaptive coaching references', () => {
  for (const root of ['.agents/skills', '.claude/skills']) {
    it(`routes planning to coaching and back under ${root}`, async () => {
      const entry = resolve(root, planning, 'SKILL.md');
      const companion = resolve(root, coaching, 'SKILL.md');
      expect(destinations(entry, await readFile(entry, 'utf8'))).toContain(companion);
      expect(destinations(companion, await readFile(companion, 'utf8'))).toContain(entry);
    });

    it(`uses the same trail fields as the endurance guide under ${root}`, async () => {
      const entry = await readFile(resolve(root, coaching, 'SKILL.md'), 'utf8');
      const guide = await readFile(resolve(references, 'endurance-training.md'), 'utf8');
      for (const field of ['trail_running', 'plannedElevationGainMeters']) {
        expect(entry).toContain(field);
        expect(guide).toContain(field);
      }
    });

    it(`routes each decision under ${root} to the canonical references`, async () => {
      const file = resolve(root, coaching, 'SKILL.md');
      const rows = (await readFile(file, 'utf8'))
        .split('\n')
        .filter((line) => line.startsWith('|'));
      for (const [decision, names] of routes) {
        const row = rows.find((line) => decision.test(line.split('|')[1]));
        expect(destinations(file, row ?? ''), String(decision)).toEqual(
          names.map((name) => resolve(references, `${name}.md`)),
        );
      }
    });
  }

  it('can open every routed guide and follow its local references', async () => {
    for (const [, names] of routes) {
      for (const name of names) {
        const file = resolve(references, `${name}.md`);
        const text = await readFile(file, 'utf8');
        expect(text, name).toMatch(/\]\(https:\/\//);
        expect(await checkLocalLinks(file, text)).toEqual([]);
      }
    }
  });
});
