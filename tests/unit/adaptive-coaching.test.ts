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
  [/available equipment/i, ['equipment-selection']],
  [/endurance/i, ['endurance-training']],
  [/run types/i, ['running-intensities']],
  [/running race/i, ['race-distance-running']],
  [/ski touring/i, ['mountain-endurance']],
  [/steep climbs/i, ['uphill-strength']],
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

    it(`keeps safety, approval and history instructions under ${root}`, async () => {
      const entry = resolve(root, coaching, 'SKILL.md');
      const coach = await readFile(entry, 'utf8');
      const plan = await readFile(resolve(root, planning, 'SKILL.md'), 'utf8');
      const injury = destinations(entry, coach).find((link) =>
        link.endsWith('/injury-management.md'),
      );
      expect(injury).toBe(resolve(references, 'injury-management.md'));
      const guide = await readFile(injury!, 'utf8');
      expect(guide).toContain('Never diagnose, certify recovery');
      expect(guide).toContain('Do not progress the affected demand');
      expect(guide).toContain('until it expires or the athlete reports it was lifted');
      expect(coach).toContain('Ambition never overrides a current restriction');
      expect(coach).toContain('do not authorize applying changes');
      expect(plan).toContain('--record-id UUID --section exercises');
      expect(plan).toContain('--section steps');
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

  it('cites the source of the running reference values and keeps them from being the default', async () => {
    for (const name of ['running-intensities', 'race-distance-running']) {
      const guide = await readFile(resolve(references, `${name}.md`), 'utf8');
      expect(guide, name).toContain('ISBN 9781718203662');
      expect(guide, name).toContain('not make these');
      expect(guide, name).not.toContain('starting points and upper bounds');
    }
  });

  it('checks totals and prescriptions against the announced progression in the final review', async () => {
    const review = await readFile(resolve(references, 'program-review.md'), 'utf8');
    expect(review).toContain('The weekly total equals the sum of its sessions');
    expect(review).toContain('holds no more than half');
  });
});
