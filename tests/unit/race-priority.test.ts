import { describe, expect, it } from 'vitest';
import {
  emptyWorkspace,
  eventSchema,
  racePriorityLabels,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const otherRaceId = id(2);
const owner = { actor: 'owner' as const };
const agent = { actor: 'agent' as const };
const run = (state: WorkspaceState, commands: CommandInput[]) =>
  applyCommands(state, commands, owner);
const createEvent = (values: Record<string, unknown>) =>
  ({
    action: 'event.create',
    values: { title: 'Synthetic race', date: '2027-06-20', kind: 'race', ...values },
  }) as CommandInput;
const updateEvent = (values: Record<string, unknown>, expectedRevision = 1) =>
  ({ action: 'event.update', id: raceId, expectedRevision, values }) as CommandInput;
const stateWithRace = (values: Record<string, unknown> = {}) =>
  run(emptyWorkspace(), [createEvent({ id: raceId, ...values })]).state;
const eventOf = (state: WorkspaceState) => state.events.find((event) => event.id === raceId)!;
const racePlanCommand = {
  action: 'racePlan.create',
  values: {
    id: id(10),
    eventId: raceId,
    courseId: null,
    briefing: '',
    pacing: [],
    assumptions: [],
    openQuestions: [],
  },
} as CommandInput;

describe('race priority when an event is created', () => {
  it('stores the priority of a race', () => {
    expect(eventOf(stateWithRace({ priority: 'A' }))).toMatchObject({
      kind: 'race',
      priority: 'A',
    });
  });

  it('allows several races with the same priority', () => {
    const state = run(stateWithRace({ priority: 'A' }), [
      createEvent({
        id: otherRaceId,
        title: 'Second goal race',
        date: '2027-09-12',
        priority: 'A',
      }),
    ]).state;
    expect(state.events.map((event) => event.priority)).toEqual(['A', 'A']);
  });

  it('stores no priority key when none is given', () => {
    expect(eventOf(stateWithRace())).not.toHaveProperty('priority');
  });

  it.each(['goal', 'other'])('refuses a priority on an event of kind %s', (kind) => {
    expect(() => run(emptyWorkspace(), [createEvent({ kind, priority: 'B' })])).toThrow(
      /Only a race has a priority/,
    );
  });

  it.each(['D', 'a', '', null])('refuses the priority %j', (priority) => {
    expect(() => run(emptyWorkspace(), [createEvent({ priority })])).toThrow();
  });
});

describe('race priority when an assistant creates an event', () => {
  it('accepts a priority on a race and on neither of them when it is left out', () => {
    const withPriority = applyCommands(emptyWorkspace(), [createEvent({ priority: 'B' })], agent);
    const withoutPriority = applyCommands(emptyWorkspace(), [createEvent({})], agent);
    expect(withPriority.state.events[0]?.priority).toBe('B');
    expect(withoutPriority.state.events[0]).not.toHaveProperty('priority');
  });

  it('refuses a priority on a goal', () => {
    expect(() =>
      applyCommands(emptyWorkspace(), [createEvent({ kind: 'goal', priority: 'A' })], agent),
    ).toThrow();
  });

  it('lets an assistant change and clear the priority of an existing race, as the owner does', () => {
    const changed = applyCommands(
      stateWithRace({ priority: 'C' }),
      [updateEvent({ priority: 'A' })],
      agent,
    );
    expect(eventOf(changed.state)).toMatchObject({ priority: 'A', revision: 2 });
    const cleared = applyCommands(changed.state, [updateEvent({ priority: null }, 2)], agent);
    expect(eventOf(cleared.state)).not.toHaveProperty('priority');
  });
});

describe('race priority when the owner updates an event', () => {
  it('sets the priority of a race that has none', () => {
    const result = run(stateWithRace(), [updateEvent({ priority: 'B' })]);
    expect(eventOf(result.state)).toMatchObject({ priority: 'B', revision: 2 });
  });

  it('changes an existing priority', () => {
    const result = run(stateWithRace({ priority: 'C' }), [updateEvent({ priority: 'A' })]);
    expect(eventOf(result.state)).toMatchObject({ priority: 'A', revision: 2 });
  });

  it('clears the priority with null', () => {
    const result = run(stateWithRace({ priority: 'A' }), [updateEvent({ priority: null })]);
    expect(eventOf(result.state)).not.toHaveProperty('priority');
    expect(eventOf(result.state).revision).toBe(2);
  });

  it('leaves the revision alone when the priority stays the same', () => {
    const state = stateWithRace({ priority: 'A' });
    const result = run(state, [updateEvent({ priority: 'A' })]);
    expect(eventOf(result.state).revision).toBe(1);
    expect(result.changes).toHaveLength(0);
  });

  it('leaves the revision alone when clearing a priority that is not set', () => {
    const result = run(stateWithRace(), [updateEvent({ priority: null })]);
    expect(eventOf(result.state).revision).toBe(1);
    expect(result.changes).toHaveLength(0);
  });

  it('keeps the priority when only the title changes', () => {
    const result = run(stateWithRace({ priority: 'B' }), [updateEvent({ title: 'Renamed race' })]);
    expect(eventOf(result.state)).toMatchObject({ title: 'Renamed race', priority: 'B' });
  });

  it('refuses a priority on a goal', () => {
    const goal = run(emptyWorkspace(), [createEvent({ id: raceId, kind: 'goal' })]).state;
    expect(() => run(goal, [updateEvent({ priority: 'A' })])).toThrow(/Only a race has a priority/);
  });

  it.each(['goal', 'other'])('clears the priority when a race changes to kind %s', (kind) => {
    const result = run(stateWithRace({ priority: 'A' }), [updateEvent({ kind })]);
    expect(eventOf(result.state)).toMatchObject({ kind, revision: 2 });
    expect(eventOf(result.state)).not.toHaveProperty('priority');
  });

  it('refuses to send a priority together with a kind that is not race', () => {
    expect(() =>
      run(stateWithRace({ priority: 'A' }), [updateEvent({ kind: 'goal', priority: 'A' })]),
    ).toThrow(/Only a race has a priority/);
  });

  it('keeps the priority when the kind stays race', () => {
    const result = run(stateWithRace({ priority: 'B' }), [updateEvent({ kind: 'race' })]);
    expect(eventOf(result.state).priority).toBe('B');
  });

  it('refuses to turn a race that has a plan into a goal', () => {
    const planned = run(stateWithRace({ priority: 'A' }), [racePlanCommand]).state;
    expect(() => run(planned, [updateEvent({ kind: 'goal' }, 1)])).toThrow();
  });
});

describe('stored events from before race priority', () => {
  it('are read without a priority and keep that shape', () => {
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

describe('review rows of an event with a priority', () => {
  it('shows the full label of the priority', () => {
    const change = applyCommands(emptyWorkspace(), [createEvent({ priority: 'A' })], agent)
      .changes[0]!;
    const rows = proposalRows(change, 'metric');
    expect(rows.find((row) => row.field === 'Priority')?.after).toBe(racePriorityLabels.A);
  });

  it('shows no priority row when none is set', () => {
    const change = applyCommands(emptyWorkspace(), [createEvent({})], agent).changes[0]!;
    const rows = proposalRows(change, 'metric');
    expect(rows.map((row) => row.field)).not.toContain('Priority');
  });
});
