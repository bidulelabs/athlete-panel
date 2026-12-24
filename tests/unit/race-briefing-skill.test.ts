import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { AGENT_RACE_BRIEFING_CHARACTERS } from '@athlete-panel/contracts';

const planningSkillPath = '.agents/skills/athlete-panel-training-planning/SKILL.md';
const coachingSkillPath = '.agents/skills/athlete-panel-training-coaching/SKILL.md';

describe('race plan skills', () => {
  it('asks for a short briefing, at the limit the server enforces, scaled to the race', async () => {
    const skill = await readFile(planningSkillPath, 'utf8');
    expect(skill).toContain(`at most ${AGENT_RACE_BRIEFING_CHARACTERS} characters`);
    expect(skill).toContain('For an effort under about 6 hours write a few lines');
    expect(skill).toContain('Never repeat what other tabs already show');
  });

  it('leaves pacing to the assistant, with no default', async () => {
    const skill = await readFile(planningSkillPath, 'utf8');
    expect(skill).toContain('Pacing has no default: write the sections yourself');
  });

  it('no longer asks for assumptions or open questions', async () => {
    for (const path of [planningSkillPath, coachingSkillPath]) {
      const skill = await readFile(path, 'utf8');
      expect(skill).not.toContain('for what you took for granted');
      expect(skill).not.toContain('for what the owner still has to answer');
      expect(skill).not.toContain('in `assumptions`');
    }
    expect(await readFile(planningSkillPath, 'utf8')).toContain(
      'do not send `assumptions` or `openQuestions`, they are refused',
    );
  });

  it('asks for the race type when a race is created and a short plan for a road race', async () => {
    const skill = await readFile(planningSkillPath, 'utf8');
    expect(skill).toContain('Always set it when you create a race');
    expect(skill).toContain('never from a GPX file');
    expect(skill).toContain(
      "A road race (`raceType: 'road'`) offers Analysis and Review from race day",
    );
    expect(skill).toContain('Keep Preparation short');
    expect(skill).toContain('Write no aid stations, gear or detailed nutrition for it');
  });
});
