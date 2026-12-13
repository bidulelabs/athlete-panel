import { describe, expect, it } from 'vitest';
import {
  agentCommandSchema,
  commandSchema,
  emptyWorkspace,
  planningScopeSchema,
  racePlanSchema,
  type CommandInput,
  type RacePlan,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { applyCommands } from '../../plugins/training/engine';
import { boundedContext } from '../../plugins/agent-bridge/proposal-validation';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';
import { gearAfterTick, gearFromForm, gearPackedLabel } from '../../plugins/race-analysis/gear';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const racePlanId = id(10);
const run = (state: WorkspaceState, commands: CommandInput[], actor: 'owner' | 'agent' = 'owner') =>
  applyCommands(state, commands, { actor });
const workspaceWithRace = () =>
  run(emptyWorkspace(), [
    {
      action: 'event.create',
      values: { id: raceId, title: 'Synthetic race', kind: 'race', date: '2027-06-20' },
    },
  ] as CommandInput[]).state;
const createRacePlan = (values: Record<string, unknown> = {}) =>
  ({
    action: 'racePlan.create',
    values: { id: racePlanId, eventId: raceId, ...values },
  }) as CommandInput;
const updateRacePlan = (values: Record<string, unknown>, expectedRevision = 1) =>
  ({ action: 'racePlan.update', id: racePlanId, expectedRevision, values }) as CommandInput;
const gearItem = (number: number, values: Record<string, unknown> = {}) => ({
  id: id(100 + number),
  name: `Item ${number}`,
  where: 'Bag',
  mandatory: false,
  ...values,
});
const gearItems = (count: number) =>
  Array.from({ length: count }, (_unused, index) => gearItem(index));
const agentGearItem = (number: number, values: Record<string, unknown> = {}) => ({
  name: `Item ${number}`,
  where: 'Bag',
  mandatory: false,
  ...values,
});
const agentStrategy = {
  briefing: '',
  pacing: [],
  assumptions: [],
  openQuestions: [],
  courseId: null,
};
const gearOf = (state: WorkspaceState) => state.racePlans[0]!.gear;

describe('gear checklist of a race plan', () => {
  it('stores each item unpacked when the owner leaves packed out, and keeps the order', () => {
    const { state } = run(workspaceWithRace(), [
      createRacePlan({ gear: [gearItem(2, { mandatory: true }), gearItem(1, { where: '' })] }),
    ]);
    expect(gearOf(state)).toEqual([
      { ...gearItem(2, { mandatory: true }), packed: false },
      { ...gearItem(1, { where: '' }), packed: false },
    ]);
  });

  it('keeps the ticks of the items an update names again, and leaves a new item unticked', () => {
    const ticked = run(workspaceWithRace(), [
      createRacePlan({
        gear: [gearItem(1, { packed: true }), gearItem(2), gearItem(3, { packed: true })],
      }),
    ]).state;
    const updated = run(ticked, [
      updateRacePlan({
        gear: [gearItem(1, { name: 'Renamed' }), gearItem(2), gearItem(4, { where: 'Drop bag' })],
      }),
    ]).state;
    expect(gearOf(updated).map(({ id: itemId, packed }) => [itemId, packed])).toEqual([
      [id(101), true],
      [id(102), false],
      [id(104), false],
    ]);
    expect(gearOf(updated)[0]!.name).toBe('Renamed');
  });

  it('ticks and unticks one item and leaves the rest of the plan as it was', () => {
    const planned = run(workspaceWithRace(), [
      createRacePlan({ target: 'Finish comfortably', briefing: 'Start easy.', gear: gearItems(2) }),
    ]).state;
    const ticked = run(planned, [
      updateRacePlan({ gear: [{ ...gearItem(0), packed: true }, gearItem(1)] }),
    ]).state;
    expect(gearOf(ticked).map((entry) => entry.packed)).toEqual([true, false]);
    expect(ticked.racePlans[0]).toEqual({
      ...planned.racePlans[0],
      revision: 2,
      gear: gearOf(ticked),
    });
    const unticked = run(ticked, [
      updateRacePlan({ gear: gearItems(2).map((entry) => ({ ...entry, packed: false })) }, 2),
    ]).state;
    expect(gearOf(unticked).map((entry) => entry.packed)).toEqual([false, false]);
  });

  it('keeps the gear when an update leaves it out, and clears it when it names an empty list', () => {
    const planned = run(workspaceWithRace(), [createRacePlan({ gear: gearItems(2) })]).state;
    const retargeted = run(planned, [updateRacePlan({ target: 'Under 8 hours' })]).state;
    expect(gearOf(retargeted)).toEqual(gearOf(planned));
    expect(gearOf(run(retargeted, [updateRacePlan({ gear: [] }, 2)]).state)).toEqual([]);
  });

  it('reads a plan stored before the gear checklist with an empty list of its own', () => {
    const [stored] = run(workspaceWithRace(), [createRacePlan()]).state.racePlans;
    const { gear: _gear, ...old } = stored!;
    expect(racePlanSchema.parse(old)).toEqual(stored);
    expect(racePlanSchema.parse(old).gear).not.toBe(racePlanSchema.parse(old).gear);
  });

  it('keeps the ticks of the owner when the agent writes the list again', () => {
    const ticked = run(workspaceWithRace(), [
      createRacePlan({ gear: [gearItem(1, { packed: true }), gearItem(2, { packed: true })] }),
    ]).state;
    const written = run(
      ticked,
      [
        updateRacePlan({
          ...agentStrategy,
          gear: [
            agentGearItem(2, { id: id(102), where: 'On me' }),
            agentGearItem(3, { id: id(103) }),
            agentGearItem(1, { id: id(101), mandatory: true }),
          ],
        }),
      ],
      'agent',
    ).state;
    expect(gearOf(written).map(({ id: itemId, packed }) => [itemId, packed])).toEqual([
      [id(102), true],
      [id(103), false],
      [id(101), true],
    ]);
  });

  it('lets the agent create the plan with a list, all unpacked', () => {
    const { state } = run(
      workspaceWithRace(),
      [createRacePlan({ ...agentStrategy, gear: [agentGearItem(1, { id: id(101) })] })],
      'agent',
    );
    expect(gearOf(state)).toEqual([{ ...gearItem(1), packed: false }]);
  });
});

describe('gear checklist limits', () => {
  const ownerAcceptsGear = (values: Record<string, unknown>) => [
    commandSchema.safeParse(createRacePlan(values)).success,
    commandSchema.safeParse(updateRacePlan(values)).success,
  ];
  const agentAcceptsGear = (values: Record<string, unknown>) => [
    agentCommandSchema.safeParse(createRacePlan({ ...agentStrategy, ...values, id: undefined }))
      .success,
    agentCommandSchema.safeParse(updateRacePlan({ ...agentStrategy, ...values })).success,
  ];
  const agentGearWith = (values: Record<string, unknown>) => ({
    gear: [agentGearItem(1, { id: undefined, ...values })],
  });
  const ownerGearWith = (values: Record<string, unknown>) => ({ gear: [gearItem(1, values)] });

  it.each([
    ['no item', { gear: [] }],
    ['60 items', { gear: gearItems(60) }],
    ['a name of 80 characters', ownerGearWith({ name: 'a'.repeat(80) })],
    ['a place of 60 characters', ownerGearWith({ where: 'a'.repeat(60) })],
    ['no place', ownerGearWith({ where: '' })],
    ['an item already packed', ownerGearWith({ packed: true })],
  ])('accepts %s from the owner', (_label, values) => {
    expect(ownerAcceptsGear(values)).toEqual([true, true]);
  });

  it.each([
    ['61 items', { gear: gearItems(61) }],
    ['a blank name', ownerGearWith({ name: '   ' })],
    ['a name of 81 characters', ownerGearWith({ name: 'a'.repeat(81) })],
    ['a place of 61 characters', ownerGearWith({ where: 'a'.repeat(61) })],
    ['half an emoji in a name', ownerGearWith({ name: 'Socks \ud83e' })],
    ['half an emoji in a place', ownerGearWith({ where: 'Bag \ud83e' })],
    ['two items with the same id', { gear: [gearItem(1), gearItem(1, { name: 'Other' })] }],
    ['an item without an id', { gear: [{ name: 'Socks', where: '', mandatory: false }] }],
    ['an item with a key the contract does not know', ownerGearWith({ weight: 200 })],
    ['a packed that is not a boolean', ownerGearWith({ packed: 'yes' })],
  ])('refuses %s from the owner', (_label, values) => {
    expect(ownerAcceptsGear(values)).toEqual([false, false]);
  });

  it.each([
    ['an item without an id, as a new one', agentGearWith({})],
    ['60 items', { gear: Array.from({ length: 60 }, (_unused, index) => agentGearItem(index)) }],
  ])('accepts %s from the agent', (_label, values) => {
    expect(agentAcceptsGear(values)).toEqual([true, true]);
  });

  it.each([
    ['an item carrying packed', agentGearWith({ packed: true })],
    ['61 items', { gear: Array.from({ length: 61 }, (_unused, index) => agentGearItem(index)) }],
    ['a blank name', agentGearWith({ name: ' ' })],
    [
      'two items with the same id',
      { gear: [agentGearItem(1, { id: id(101) }), agentGearItem(2, { id: id(101) })] },
    ],
  ])('refuses %s from the agent', (_label, values) => {
    expect(agentAcceptsGear(values)).toEqual([false, false]);
  });

  it('stores a trimmed name and place', () => {
    const { state } = run(workspaceWithRace(), [
      createRacePlan({ gear: [gearItem(1, { name: '  Headlamp  ', where: '  Bag ' })] }),
    ]);
    expect(gearOf(state)[0]).toMatchObject({ name: 'Headlamp', where: 'Bag' });
  });
});

describe('gear checklist in a proposal', () => {
  it('names the items in the review rows, with no id and no packed row', () => {
    const planned = run(workspaceWithRace(), [createRacePlan()]).state;
    const [change] = run(
      planned,
      [
        updateRacePlan({
          ...agentStrategy,
          gear: [
            agentGearItem(1, { id: id(101), name: 'Headlamp', where: 'Drop bag', mandatory: true }),
          ],
        }),
      ],
      'agent',
    ).changes;
    const rows = proposalRows(change!, 'metric');
    expect(rows.map((row) => `${row.field}: ${row.after}`)).toContain(
      'Gear · Gear item 1: Headlamp, Drop bag',
    );
    expect(rows.find((row) => row.field === 'Gear · Gear item 1')?.fields).toEqual([
      { field: 'Name', value: 'Headlamp' },
      { field: 'Where', value: 'Drop bag' },
      { field: 'Mandatory', value: 'Yes' },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/Packed|"Id"/);
    expect(JSON.stringify(rows)).not.toContain(id(101));
  });

  describe('when the owner has ticked an item', () => {
    const headlamp = gearItem(1, { name: 'Headlamp', where: 'Drop bag', packed: true });
    const poles = gearItem(2, { name: 'Poles' });
    const agentHeadlamp = (values: Record<string, unknown> = {}) =>
      agentGearItem(1, { id: id(101), name: 'Headlamp', where: 'Drop bag', ...values });
    const agentPoles = () => agentGearItem(2, { id: id(102), name: 'Poles' });
    const headlampTickField = 'Gear · Gear item 1 · Packed (Headlamp, Drop bag)';
    const tickRowsAfterAgentWrites = (gear: Record<string, unknown>[]) => {
      const withTicks = run(workspaceWithRace(), [
        createRacePlan({ gear: [headlamp, poles] }),
      ]).state;
      const [change] = run(
        withTicks,
        [updateRacePlan({ ...agentStrategy, gear })],
        'agent',
      ).changes;
      return proposalRows(change!, 'metric').filter((row) => row.field.includes(' · Packed'));
    };

    it('shows the lost tick when the agent replaces the item with an identical one under a new id', () => {
      expect(tickRowsAfterAgentWrites([agentHeadlamp({ id: id(150) }), agentPoles()])).toEqual([
        { field: headlampTickField, before: 'Yes', after: 'Not kept' },
      ]);
    });

    it('names the row and the place of the item that loses its tick when two packed items share a name', () => {
      const bagHeadlamp = gearItem(1, { name: 'Headlamp', where: 'Bag', packed: true });
      const dropBagHeadlamp = gearItem(2, { name: 'Headlamp', where: 'Drop bag', packed: true });
      const withTwinTicks = run(workspaceWithRace(), [
        createRacePlan({ gear: [bagHeadlamp, dropBagHeadlamp] }),
      ]).state;
      const [change] = run(
        withTwinTicks,
        [
          updateRacePlan({
            ...agentStrategy,
            gear: [
              agentGearItem(1, { id: id(101), name: 'Headlamp', where: 'Bag' }),
              agentGearItem(2, { id: id(150), name: 'Headlamp', where: 'Drop bag' }),
            ],
          }),
        ],
        'agent',
      ).changes;
      expect(
        proposalRows(change!, 'metric').filter((row) => row.field.includes(' · Packed')),
      ).toEqual([
        {
          field: 'Gear · Gear item 2 · Packed (Headlamp, Drop bag)',
          before: 'Yes',
          after: 'Not kept',
        },
      ]);
    });

    it('shows the tick moving to the other entry when the agent swaps the ids of two items that read the same', () => {
      const bagHeadlamp = gearItem(1, { name: 'Headlamp', where: 'Bag', packed: true });
      const dropBagHeadlamp = gearItem(2, { name: 'Headlamp', where: 'Drop bag' });
      const withOneTick = run(workspaceWithRace(), [
        createRacePlan({ gear: [bagHeadlamp, dropBagHeadlamp] }),
      ]).state;
      const [change] = run(
        withOneTick,
        [
          updateRacePlan({
            ...agentStrategy,
            gear: [
              agentGearItem(1, { id: id(102), name: 'Headlamp', where: 'Bag' }),
              agentGearItem(2, { id: id(101), name: 'Headlamp', where: 'Drop bag' }),
            ],
          }),
        ],
        'agent',
      ).changes;
      expect((change!.after as RacePlan).gear.map((item) => item.packed)).toEqual([false, true]);
      expect(
        proposalRows(change!, 'metric').filter((row) => row.field.includes(' · Packed')),
      ).toEqual([
        {
          field: 'Gear · Gear item 1 · Packed (Headlamp, Bag)',
          before: 'Yes',
          after: 'Moved to gear item 2 (Headlamp, Drop bag)',
        },
      ]);
    });

    it('shows the tick moving off a mandatory item when the agent swaps its id with an optional one of the same name and place', () => {
      const mandatoryHeadlamp = gearItem(1, {
        name: 'Headlamp',
        where: 'Bag',
        mandatory: true,
        packed: true,
      });
      const optionalHeadlamp = gearItem(2, { name: 'Headlamp', where: 'Bag' });
      const withMandatoryTick = run(workspaceWithRace(), [
        createRacePlan({ gear: [mandatoryHeadlamp, optionalHeadlamp] }),
      ]).state;
      const [change] = run(
        withMandatoryTick,
        [
          updateRacePlan({
            ...agentStrategy,
            gear: [
              agentGearItem(1, { id: id(102), name: 'Headlamp', where: 'Bag', mandatory: true }),
              agentGearItem(2, { id: id(101), name: 'Headlamp', where: 'Bag' }),
            ],
          }),
        ],
        'agent',
      ).changes;
      expect((change!.after as RacePlan).gear.map((item) => item.packed)).toEqual([false, true]);
      expect(
        proposalRows(change!, 'metric').filter((row) => row.field.includes(' · Packed')),
      ).toEqual([
        {
          field: 'Gear · Gear item 1 · Packed (Headlamp, Bag, mandatory)',
          before: 'Yes',
          after: 'Moved to gear item 2 (Headlamp, Bag)',
        },
      ]);
    });

    it('shows the tick moving when two entries differ only by a place that reads like the mandatory mark', () => {
      const mandatoryHeadlamp = gearItem(1, {
        name: 'Headlamp',
        where: 'Bag',
        mandatory: true,
        packed: true,
      });
      const lookalikeHeadlamp = gearItem(2, { name: 'Headlamp', where: 'Bag, mandatory' });
      const withMandatoryTick = run(workspaceWithRace(), [
        createRacePlan({ gear: [mandatoryHeadlamp, lookalikeHeadlamp] }),
      ]).state;
      const [change] = run(
        withMandatoryTick,
        [
          updateRacePlan({
            ...agentStrategy,
            gear: [
              agentGearItem(1, { id: id(102), name: 'Headlamp', where: 'Bag', mandatory: true }),
              agentGearItem(2, { id: id(101), name: 'Headlamp', where: 'Bag, mandatory' }),
            ],
          }),
        ],
        'agent',
      ).changes;
      expect((change!.after as RacePlan).gear.map((item) => item.packed)).toEqual([false, true]);
      expect(
        proposalRows(change!, 'metric').filter((row) => row.field.includes(' · Packed')),
      ).toEqual([
        {
          field: 'Gear · Gear item 1 · Packed (Headlamp, Bag, mandatory)',
          before: 'Yes',
          after: 'Moved to gear item 2 (Headlamp, Bag, mandatory)',
        },
      ]);
    });

    it('shows no moved tick when the ticked item is renamed in place or pushed down by a new item', () => {
      expect(tickRowsAfterAgentWrites([agentHeadlamp({ name: 'Lamp' }), agentPoles()])).toEqual([]);
      expect(
        tickRowsAfterAgentWrites([
          agentGearItem(3, { id: id(150), name: 'Gloves' }),
          agentHeadlamp(),
          agentPoles(),
        ]),
      ).toEqual([]);
    });

    it('shows the lost tick when the agent removes the item', () => {
      expect(tickRowsAfterAgentWrites([agentPoles()])).toEqual([
        { field: headlampTickField, before: 'Yes', after: 'Not kept' },
      ]);
    });

    it('shows no lost tick when the item is kept by its id, even when the list is reordered', () => {
      expect(tickRowsAfterAgentWrites([agentPoles(), agentHeadlamp()])).toEqual([]);
    });
  });
});

describe('gear checklist form', () => {
  const saved: RacePlan['gear'] = [
    { ...gearItem(1), packed: true } as RacePlan['gear'][number],
    { ...gearItem(2), packed: false } as RacePlan['gear'][number],
  ];
  const formOf = (rows: { id: string; name: string; where: string; mandatory: boolean }[]) => {
    const form = new FormData();
    for (const row of rows) {
      form.append('gearId', row.id);
      form.append('gearName', row.name);
      form.append('gearWhere', row.where);
      if (row.mandatory) form.append('gearMandatory', row.id);
    }
    return form;
  };

  it('reads the rows in order, trimmed, with mandatory by id and ticks from what is saved', () => {
    const editedGear = gearFromForm(
      formOf([
        { id: id(102), name: ' Spare socks ', where: ' On me ', mandatory: true },
        { id: id(101), name: 'Item 1', where: 'Bag', mandatory: false },
        { id: id(109), name: 'New', where: '', mandatory: false },
      ]),
      saved,
    );
    expect(editedGear).toEqual([
      { id: id(102), name: 'Spare socks', where: 'On me', mandatory: true, packed: false },
      { id: id(101), name: 'Item 1', where: 'Bag', mandatory: false, packed: true },
      { id: id(109), name: 'New', where: '', mandatory: false, packed: false },
    ]);
  });

  it('gives back the saved list unchanged when nothing was edited', () => {
    const editedGear = gearFromForm(formOf(saved.map(({ packed: _packed, ...row }) => row)), saved);
    expect(JSON.stringify(editedGear)).toBe(JSON.stringify(saved));
  });

  it('flips the tick of one item only', () => {
    expect(gearAfterTick(saved, id(102)).map((entry) => entry.packed)).toEqual([true, true]);
    expect(gearAfterTick(saved, id(101)).map((entry) => entry.packed)).toEqual([false, false]);
    expect(saved.map((entry) => entry.packed)).toEqual([true, false]);
  });

  it('counts what is packed and says how many mandatory items are not', () => {
    const mandatoryItem = (number: number, packed: boolean) =>
      ({ ...gearItem(number, { mandatory: true }), packed }) as RacePlan['gear'][number];
    expect(gearPackedLabel(saved)).toBe('1 of 2 packed');
    expect(
      gearPackedLabel([mandatoryItem(1, false), mandatoryItem(2, true), mandatoryItem(3, false)]),
    ).toBe('1 of 3 packed · 2 mandatory not packed');
    expect(gearPackedLabel([mandatoryItem(1, true)])).toBe('1 of 1 packed');
  });
});

describe('gear checklist in the planning context of a race', () => {
  const contextOf = (state: WorkspaceState, allowRaceScenarios = false) =>
    boundedContext(
      state,
      planningScopeSchema.parse({
        from: '2027-01-01',
        to: '2027-12-31',
        includeNotes: false,
        raceIds: [raceId],
        allowRaceScenarios,
      }),
    );
  const planRowOf = (state: WorkspaceState, allowRaceScenarios = false) =>
    contextOf(state, allowRaceScenarios).racePlans![0]!;
  const stateWith = (values: Record<string, unknown>) =>
    run(workspaceWithRace(), [createRacePlan(values)]).state;

  it('leaves gear out of the row of a plan that has none, with or without race scenarios', () => {
    const state = stateWith({ target: 'Finish comfortably' });
    expect(planRowOf(state)).not.toHaveProperty('gear');
    expect(planRowOf(state, true)).not.toHaveProperty('gear');
  });

  it('holds the gear with its ticks in the row of a plan that has some', () => {
    const state = stateWith({ gear: [gearItem(1, { packed: true }), gearItem(2)] });
    for (const allowRaceScenarios of [false, true])
      expect(planRowOf(state, allowRaceScenarios)).toHaveProperty('gear', [
        { ...gearItem(1), packed: true },
        { ...gearItem(2), packed: false },
      ]);
  });

  it('changes the digest when a tick changes, and goes back to no gear when the list is emptied', () => {
    const state = stateWith({ gear: [gearItem(1)] });
    const digestOf = (workspace: WorkspaceState) => digest(canonical(contextOf(workspace)));
    const ticked = run(state, [updateRacePlan({ gear: [{ ...gearItem(1), packed: true }] })]).state;
    expect(digestOf(ticked)).not.toBe(digestOf(state));
    const emptied = run(state, [updateRacePlan({ gear: [] })]).state;
    expect(planRowOf(emptied)).not.toHaveProperty('gear');
  });
});
