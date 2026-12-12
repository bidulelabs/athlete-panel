import { describe, expect, it } from 'vitest';
import {
  describeAgentAccess,
  emptyWorkspace,
  grantScopeSchema,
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
const contextOf = (state: WorkspaceState, values: Record<string, unknown>) =>
  boundedContext(state, planningScopeSchema.parse({ ...scopeFields, ...values }));
const digestOf = (values: Record<string, unknown>) =>
  digest(canonical(contextOf(workspace(), values)));

describe('race scenario permission', () => {
  it.each([true, false])('refuses allowRaceScenarios %s without a race', (allowRaceScenarios) => {
    const planning = (values: Record<string, unknown>) =>
      grantScopeSchema.safeParse({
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
    const access = (values: Record<string, unknown>) =>
      describeAgentAccess(
        grantScopeSchema.parse({
          version: 2,
          history: null,
          planning: { ...scopeFields, raceIds: [springRace], ...values },
        }),
      );
    expect(access({ allowRaceScenarios: true })).toContain(
      'Race scenarios: shared, with the effort, weather and weather note of the race plan, and the assistant can propose new ones (never applied to the plan).',
    );
    expect(access({ allowRaceScenarios: false })).toContain(
      'Race scenarios: not shared, and none can be proposed.',
    );
    expect(access({})).toContain('Race scenarios: not shared, and none can be proposed.');
  });
});

describe('context with race scenarios', () => {
  it('holds the effort and weather of the race plan and the scenarios of the granted races only', () => {
    const context = contextOf(workspace(), {
      raceIds: [springRace],
      allowRaceScenarios: true,
    });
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
    const context = contextOf(workspace(), {
      raceIds: [springRace, summerRace],
      allowRaceScenarios: true,
    });
    expect(context.raceScenarios?.map((scenario) => scenario.id)).toEqual([
      hotScenario,
      longStopsScenario,
      otherRaceScenario,
    ]);
  });

  it.each([
    ['a race grant without the flag', { raceIds: [springRace] }],
    ['a race grant with the flag false', { raceIds: [springRace], allowRaceScenarios: false }],
    ['a grant without a race', {}],
  ])('holds no scenarios and no effort or weather for %s', (_label, values) => {
    const context = contextOf(workspace(), values);
    expect(context).not.toHaveProperty('raceScenarios');
    for (const racePlan of context.racePlans ?? []) {
      expect(racePlan).not.toHaveProperty('effortPercent');
      expect(racePlan).not.toHaveProperty('weatherPercent');
      expect(racePlan).not.toHaveProperty('weatherNote');
    }
  });

  it('changes the digest only for a grant with the flag when a scenario changes', () => {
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
    const digestIn = (state: WorkspaceState, values: Record<string, unknown>) =>
      digest(canonical(contextOf(state, { raceIds: [springRace], ...values })));
    expect(digestIn(edited, { allowRaceScenarios: true })).not.toBe(
      digestIn(workspace(), { allowRaceScenarios: true }),
    );
    expect(digestIn(edited, {})).toBe(digestIn(workspace(), {}));
  });

  it('keeps the digest of a race grant without the flag as the earlier release computed it', () => {
    expect(digestOf({ raceIds: [springRace] })).toBe(
      'e754f444ac9844e1c637fb3b07191116a2b9f892397db369800ee1482f5d1e4e',
    );
  });

  it('reads a stored context from before the flag as holding no scenarios', () => {
    const { raceScenarios: _raceScenarios, ...stored } = workspace();
    const context = proposalContextSchema.parse({
      version: 3,
      scope: planningScopeSchema.parse({ ...scopeFields, raceIds: [springRace] }),
      digest: 'a'.repeat(64),
      snapshot: stored,
    });
    expect('snapshot' in context && context.snapshot.raceScenarios).toEqual([]);
  });
});
