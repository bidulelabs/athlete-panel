import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  eventSchema,
  raceTypeLabels,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';

const raceId = '00000000-0000-4000-8000-000000000001';
const owner = { actor: 'owner' as const };
const agent = { actor: 'agent' as const };
const run = (state: WorkspaceState, commands: CommandInput[]) =>
  applyCommands(state, commands, owner);
const createEvent = (values: Record<string, unknown>) =>
  ({
    action: 'event.create',
    values: { title: 'Synthetic race', date: '2027-06-20', kind: 'race', ...values },
  }) as CommandInput;
const updateEvent = (values: Record<string, unknown>) =>
  ({ action: 'event.update', id: raceId, expectedRevision: 1, values }) as CommandInput;
const stateWithRace = (values: Record<string, unknown> = {}) =>
  run(emptyWorkspace(), [createEvent({ id: raceId, ...values })]).state;
const eventOf = (state: WorkspaceState) => state.events.find((event) => event.id === raceId)!;

describe('race type when an event is created', () => {
  it.each(['road', 'trail'])('stores the type %s of a race', (raceType) => {
    expect(eventOf(stateWithRace({ raceType }))).toMatchObject({ kind: 'race', raceType });
  });

  it('stores no type key when none is given', () => {
    expect(eventOf(stateWithRace())).not.toHaveProperty('raceType');
  });

  it.each(['goal', 'other'])('refuses a type on an event of kind %s', (kind) => {
    expect(() => run(emptyWorkspace(), [createEvent({ kind, raceType: 'road' })])).toThrow(
      /Only a race has a race type/,
    );
  });

  it.each(['Road', 'gravel', '', null])('refuses the type %j', (raceType) => {
    expect(() => run(emptyWorkspace(), [createEvent({ raceType })])).toThrow();
  });
});

describe('race type when an assistant creates an event', () => {
  it('accepts a type on a race', () => {
    const created = applyCommands(emptyWorkspace(), [createEvent({ raceType: 'road' })], agent);
    expect(created.state.events[0]?.raceType).toBe('road');
  });

  it('refuses a type on a goal', () => {
    expect(() =>
      applyCommands(emptyWorkspace(), [createEvent({ kind: 'goal', raceType: 'road' })], agent),
    ).toThrow();
  });

  it('lets an assistant change the type of an existing race, as the owner does', () => {
    const changed = applyCommands(
      stateWithRace({ raceType: 'trail' }),
      [updateEvent({ raceType: 'road' })],
      agent,
    );
    expect(eventOf(changed.state)).toMatchObject({ raceType: 'road', revision: 2 });
    expect(
      eventOf(applyCommands(stateWithRace(), [updateEvent({ raceType: 'road' })], agent).state),
    ).toMatchObject({ raceType: 'road' });
  });
});

describe('race type when the owner updates an event', () => {
  it('sets the type of a race that has none', () => {
    const result = run(stateWithRace(), [updateEvent({ raceType: 'road' })]);
    expect(eventOf(result.state)).toMatchObject({ raceType: 'road', revision: 2 });
  });

  it('changes the type back to trail', () => {
    const result = run(stateWithRace({ raceType: 'road' }), [updateEvent({ raceType: 'trail' })]);
    expect(eventOf(result.state)).toMatchObject({ raceType: 'trail', revision: 2 });
  });

  it('leaves the revision alone when the type stays the same', () => {
    const result = run(stateWithRace({ raceType: 'road' }), [updateEvent({ raceType: 'road' })]);
    expect(eventOf(result.state).revision).toBe(1);
    expect(result.changes).toHaveLength(0);
  });

  it('keeps the type when only the title changes', () => {
    const result = run(stateWithRace({ raceType: 'road' }), [updateEvent({ title: 'Renamed' })]);
    expect(eventOf(result.state)).toMatchObject({ title: 'Renamed', raceType: 'road' });
  });

  it('refuses a type on a goal', () => {
    const goal = run(emptyWorkspace(), [createEvent({ id: raceId, kind: 'goal' })]).state;
    expect(() => run(goal, [updateEvent({ raceType: 'road' })])).toThrow();
  });

  it.each(['goal', 'other'])('clears the type when a race changes to kind %s', (kind) => {
    const result = run(stateWithRace({ raceType: 'road' }), [updateEvent({ kind })]);
    expect(eventOf(result.state)).toMatchObject({ kind, revision: 2 });
    expect(eventOf(result.state)).not.toHaveProperty('raceType');
  });

  it('refuses a null type', () => {
    expect(() =>
      run(stateWithRace({ raceType: 'road' }), [updateEvent({ raceType: null })]),
    ).toThrow();
  });
});

describe('stored events from before race type', () => {
  it('are read without a type and keep that shape', () => {
    const stored = {
      id: raceId,
      title: 'Synthetic race',
      date: '2027-06-20',
      kind: 'race',
      notes: '',
      revision: 1,
    };
    expect(eventSchema.parse(stored)).toEqual(stored);
  });
});

describe('review rows of an event with a type', () => {
  it('shows the label of the type', () => {
    const change = applyCommands(emptyWorkspace(), [createEvent({ raceType: 'road' })], agent)
      .changes[0]!;
    const rows = proposalRows(change, 'metric');
    expect(rows.find((row) => row.field === 'Race type')?.after).toBe(raceTypeLabels.road);
  });

  it('shows no type row when none is set', () => {
    const change = applyCommands(emptyWorkspace(), [createEvent({})], agent).changes[0]!;
    expect(proposalRows(change, 'metric').map((row) => row.field)).not.toContain('Race type');
  });
});
