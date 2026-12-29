import { projectRole } from '../../plugins/agent-bridge/role-policy';
import { savedRole } from '../fixtures/agent-roles';
import { describe, expect, it } from 'vitest';
import {
  describeAgentAccess,
  emptyWorkspace,
  agentAccessSchema,
  planningScopeSchema,
  proposalContextSchema,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { applyCommands } from '../../plugins/training/engine';
import { boundedContext } from '../../plugins/agent-bridge/proposal-validation';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const [springRace, summerRace, hotScenario, longStopsScenario, otherRaceScenario] = [
  1, 2, 11, 12, 13,
].map(id);
const stationId = id(20);
const scopeFields = { from: '2026-10-01', to: '2027-10-01', includeNotes: false };
const assumption = { effortPercent: 8, weatherPercent: 6.5, weatherNote: 'Hot afternoon' };

const workspace = () =>
  applyCommands(
    emptyWorkspace(),
    [
      {
        action: 'event.create',
        values: { id: springRace, title: 'Spring', kind: 'race', date: '2027-04-04' },
      },
      {
        action: 'event.create',
        values: { id: summerRace, title: 'Summer', kind: 'race', date: '2027-06-20' },
      },
      { action: 'racePlan.create', values: { id: id(10), eventId: springRace } },
      { action: 'racePlan.create', values: { id: id(14), eventId: summerRace } },
      { action: 'racePlan.update', id: id(10), expectedRevision: 1, values: assumption },
      ...[
        [hotScenario, springRace, 'Hot day'],
        [longStopsScenario, springRace, 'Long stops'],
        [otherRaceScenario, summerRace, 'Summer plan B'],
      ].map(([scenarioId, eventId, name]) => ({
        action: 'raceScenario.create' as const,
        values: {
          id: scenarioId,
          eventId,
          name,
          ...assumption,
          stops: [{ stationId, stopSeconds: 600 }],
          basedOn: { courseId: null, stations: [{ id: stationId, distanceMeters: 12000 }] },
        },
      })),
    ] as CommandInput[],
    { actor: 'owner' },
  ).state;
const coaching = (races?: string[], race = true) =>
  projectRole(
    { ...savedRole('Full coaching', scopeFields.from), races },
    { race, activities: true, garmin: true },
  );
const contextOf = (state: WorkspaceState, races?: string[]) =>
  boundedContext(state, coaching(races).planning!);

describe('race scenario permission', () => {
  it.each([true, false])('refuses allowRaceScenarios %s without a race', (allowRaceScenarios) => {
    const planning = (values: Record<string, unknown>) =>
      agentAccessSchema.safeParse({
        version: 2,
        history: null,
        planning: { ...scopeFields, allowRaceScenarios, ...values },
      }).success;
    expect(planning({})).toBe(false);
    expect(planning({ raceIds: [springRace] })).toBe(true);
  });

  it.each(['yes', 'on', 1, null, {}, [true]])('refuses %j as allowRaceScenarios', (value) => {
    expect(
      planningScopeSchema.safeParse({
        ...scopeFields,
        raceIds: [springRace],
        allowRaceScenarios: value,
      }).success,
    ).toBe(false);
  });

  it('says whether race scenarios are shared', () => {
    expect(describeAgentAccess(coaching([springRace!]))).toContain(
      'Race scenarios: shared, with the effort, weather and weather note of the race plan, and the assistant can propose new ones (never applied to the plan).',
    );
    for (const grant of [coaching(), coaching([springRace!], false)])
      expect(describeAgentAccess(grant)).toContain(
        'Race scenarios: not shared, and none can be proposed.',
      );
  });
});

describe('context with race scenarios', () => {
  it('holds the effort and weather of the race plan and the scenarios of the granted races only', () => {
    const context = contextOf(workspace(), [springRace!]);
    expect(context.racePlans).toMatchObject([{ eventId: springRace, ...assumption }]);
    expect(context.raceScenarios?.map((scenario) => scenario.id)).toEqual([
      hotScenario,
      longStopsScenario,
    ]);
    expect(context.raceScenarios?.[0]).toMatchObject({
      eventId: springRace,
      name: 'Hot day',
      ...assumption,
      stops: [{ stationId, stopSeconds: 600 }],
    });
  });

  it('holds the scenarios of every granted race', () => {
    const context = contextOf(workspace(), [springRace!, summerRace!]);
    expect(context.raceScenarios?.map((scenario) => scenario.id)).toEqual([
      hotScenario,
      longStopsScenario,
      otherRaceScenario,
    ]);
  });

  it('hides scenarios and race plans outside the selection or when race analysis is disabled', () => {
    const plan = projectRole(savedRole('Plan', scopeFields.from), {
      race: true,
      garmin: true,
      activities: true,
    });
    for (const grant of [plan, coaching(), coaching([springRace!], false)]) {
      const context = boundedContext(workspace(), grant.planning!);
      expect(context).not.toHaveProperty('raceScenarios');
      expect(context).not.toHaveProperty('racePlans');
    }
  });

  it('changes the digest only if the edited race is selected', () => {
    const edited = applyCommands(
      workspace(),
      [
        {
          action: 'raceScenario.update',
          id: hotScenario,
          expectedRevision: 1,
          values: { effortPercent: 12 },
        },
      ] as CommandInput[],
      { actor: 'owner' },
    ).state;
    const digestIn = (state: WorkspaceState, raceId: string) =>
      digest(canonical(contextOf(state, [raceId])));
    expect(digestIn(edited, springRace!)).not.toBe(digestIn(workspace(), springRace!));
    expect(digestIn(edited, summerRace!)).toBe(digestIn(workspace(), summerRace!));
  });

  it('reads a stored proposal snapshot with no scenarios', () => {
    const { raceScenarios: _raceScenarios, ...stored } = workspace();
    const context = proposalContextSchema.parse({
      version: 3,
      scope: planningScopeSchema.parse({ ...scopeFields, raceIds: [springRace] }),
      digest: 'a'.repeat(64),
      snapshot: { ...stored, accessDigest: 'b'.repeat(64) },
    });
    expect(context.snapshot.raceScenarios).toEqual([]);
  });
});
