import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { RACE_SCENARIO_LIMIT, agentCommandSchema } from '@athlete-panel/contracts';
import { RACE_SCENARIO_DRAFTS_PER_RACE } from '../../plugins/agent-bridge/race-scenario-drafts';

const planningSkillPath = '.agents/skills/athlete-panel-training-planning/SKILL.md';
const coachingSkillPath = '.agents/skills/athlete-panel-training-coaching/SKILL.md';
const claudePlanningSkillPath = '.claude/skills/athlete-panel-training-planning/SKILL.md';

async function readRaceScenarioParagraph() {
  const skill = await readFile(planningSkillPath, 'utf8');
  const paragraph = skill.split('\n\n').find((part) => part.startsWith('Race scenarios need'));
  expect(paragraph).toBeDefined();
  return paragraph!;
}

describe('race scenario skills', () => {
  it('names the permission, the command and the numbers an assistant quotes', async () => {
    const paragraph = await readRaceScenarioParagraph();
    expect(paragraph).toContain('`scope.allowRaceScenarios: true`');
    expect(paragraph).toContain('raceScenario.create');
    expect(paragraph).toContain('pnpm agent propose --check');
    expect(paragraph).toContain('`raceScenarioOutcomes`');
    expect(paragraph).toContain('never compute or round a finish yourself');
    expect(paragraph).toContain('`race_analysis_unavailable`');
  });

  it('gives the limits the server enforces', async () => {
    const paragraph = await readRaceScenarioParagraph();
    expect(paragraph).toContain(`at most ${RACE_SCENARIO_DRAFTS_PER_RACE} scenarios per race`);
    expect(paragraph).toContain(`at most ${RACE_SCENARIO_LIMIT} scenarios counting the owner's`);
    expect(paragraph).toContain('must not also create or change that race');
  });

  it('keeps the plan out of what an assistant says it changed', async () => {
    const paragraph = await readRaceScenarioParagraph();
    expect(paragraph).toContain('so never say the plan changed');
    expect(paragraph).toContain('never edits or deletes a saved scenario');
  });

  it('shows a command the server accepts', async () => {
    const paragraph = await readRaceScenarioParagraph();
    for (const field of ['eventId', 'courseId', 'name', 'effortPercent', 'weatherPercent'])
      expect(paragraph).toContain(field);
    expect(
      agentCommandSchema.safeParse({
        action: 'raceScenario.create',
        values: {
          eventId: '00000000-0000-4000-8000-000000000001',
          courseId: null,
          name: 'Heat from noon',
          effortPercent: 0,
          weatherPercent: 8,
          weatherNote: '',
          weatherSource: { name: 'Synthetic forecast', readAt: '2026-12-10T08:00:00Z' },
          stops: [{ stationId: '00000000-0000-4000-8000-000000000002', stopSeconds: 600 }],
        },
      }).success,
    ).toBe(true);
  });

  it('tells the coaching workflow which scenarios are worth drafting', async () => {
    const skill = await readFile(coachingSkillPath, 'utf8');
    expect(skill).toContain('draft one only where the owner has a real choice');
    expect(skill).toContain('keep to three drafts per race');
  });

  it('is the same text in the generated Claude copy', async () => {
    const claudeSkill = await readFile(claudePlanningSkillPath, 'utf8');
    expect(claudeSkill).toContain((await readRaceScenarioParagraph()).slice(0, 200));
  });
});
