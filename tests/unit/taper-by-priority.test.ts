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

  it('leaves out a recovery when the grant ends on race day', async () => {
    const section = await readTaperSection();
    expect(section).toContain('cut each phase to those dates and leave it out when no day remains');
    expect(section).toContain('leaves the proposal period open for recovery after race day');
    expect(section).toContain('If the approved period ends on race day, omit recovery');
  });

  it('lowers the week target of the phase holding the first day of a short taper week', async () => {
    const section = await readTaperSection();
    expect(section).toContain('In an outline of the season');
    expect(section).toContain(
      "Lower that week's target with `editedWeeks` on the phase that holds the week's first day",
    );
  });

  it('leaves an owning phase that crosses the grant edge as it is', async () => {
    const section = await readTaperSection();
    expect(section).toContain(
      'Do this only when you may change phases and that whole phase lies inside the proposal dates',
    );
    expect(section).toContain('leave that phase as it is');
    expect(section).toContain('say in the summary which weekly target stays');
  });

  it('is linked from the training-planning skill', async () => {
    const skill = await readFile(planningSkillPath, 'utf8');
    expect(skill).toContain(
      '../athlete-panel-training-coaching/SKILL.md#taper-and-recovery-by-race-priority',
    );
  });
});
