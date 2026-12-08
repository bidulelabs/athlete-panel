import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';

const coachingSkillPath = '.agents/skills/athlete-panel-training-coaching/SKILL.md';
const planningSkillPath = '.agents/skills/athlete-panel-training-planning/SKILL.md';

async function readTaperSection(): Promise<string> {
  const skill = await readFile(coachingSkillPath, 'utf8');
  const heading = '## Taper and recovery by race priority\n';
  expect(skill).toContain(heading);
  return skill.split(heading)[1].split('\n## ')[0];
}

describe('taper and recovery by race priority', () => {
  it('gives each priority its own range', async () => {
    const section = await readTaperSection();
    expect(section).toContain(
      '- **A race:** a taper of one to two weeks, then a full recovery week.',
    );
    expect(section).toContain(
      '- **B race:** a short taper of two to seven days, up to ten to fourteen days',
    );
    expect(section).toContain('- **C race:** no taper and no recovery phase.');
  });

  it('asks for a missing priority instead of guessing it', async () => {
    const section = await readTaperSection();
    expect(section).toContain('do not guess one. Ask once which priority each of those races has');
    expect(section).toContain('cannot change the priority of an existing race');
  });

  it('keeps the hardest training between a B race and the A race that follows', async () => {
    const section = await readTaperSection();
    expect(section).toContain('hardest training between a B race and the A race that follows it');
  });

  it('is linked from the training-planning skill', async () => {
    const skill = await readFile(planningSkillPath, 'utf8');
    expect(skill).toContain(
      '../athlete-panel-training-coaching/SKILL.md#taper-and-recovery-by-race-priority',
    );
  });
});
