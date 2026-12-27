import { describe, expect, it } from 'vitest';
import {
  agentCommandSchema,
  commandSchema,
  describeAgentAccess,
  emptyRaceNutrition,
  emptyWorkspace,
  grantScopeSchema,
  nutritionAmountMaximums,
  planningScopeSchema,
  raceNutritionMaximums,
  type AgentCommand,
  type Command,
  type CommandInput,
  type EntityChange,
  type NutritionProduct,
  type PlanningScope,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { assertBounded, assertKnownProducts } from '../../plugins/agent-bridge/proposal-validation';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const gel: NutritionProduct = {
  id: id(10),
  name: 'Synthetic citrus gel',
  kind: 'gel',
  carbohydrateGrams: 30,
  fluidMillilitres: null,
  sodiumMilligrams: 50,
  caffeineMilligrams: 0,
  source: 'label',
  tolerance: 'comfortable',
};
const drink: NutritionProduct = {
  ...gel,
  id: id(11),
  name: 'Synthetic drink mix',
  kind: 'drink',
  carbohydrateGrams: 40,
  fluidMillilitres: 500,
};
const perHour = { carbohydrateGrams: 40, fluidMillilitres: null, sodiumMilligrams: 0 };
const nutrition = { products: [gel, drink], carryCapacityMillilitres: 1000, preferences: 'Vegan.' };
const saveProfile = (values: Record<string, unknown> = {}) =>
  applyCommands(
    emptyWorkspace(),
    [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: { displayName: 'Synthetic owner', ...values },
      },
    ],
    { actor: 'owner' },
  ).state;
const withoutNutrition = saveProfile();
const withNutrition = saveProfile({ nutrition });
const nutritionUpdate = (values: unknown, expectedRevision = 1) =>
  ({ action: 'nutrition.update', expectedRevision, values }) as AgentCommand;
const run = (state: WorkspaceState, commands: AgentCommand[]) =>
  applyCommands(state, commands, { actor: 'agent' });
const savedNutrition = (state: WorkspaceState, commands: AgentCommand[]) =>
  run(state, commands).state.profile!.nutrition!;
const accepts = (command: unknown) => agentCommandSchema.safeParse(command).success;
const refusesWhenRun = (state: WorkspaceState, commands: AgentCommand[], message: RegExp) =>
  expect(() => run(state, commands)).toThrow(message);

describe('nutrition.update command', () => {
  it('accepts each field on its own and a whole patch', () => {
    for (const values of [
      { products: [gel] },
      { carryCapacityMillilitres: 800 },
      { carryCapacityMillilitres: null },
      { preferences: '' },
      { usualPerHour: perHour },
      { goalPerHour: perHour },
      { ...nutrition, usualPerHour: perHour, goalPerHour: perHour },
    ])
      expect(accepts(nutritionUpdate(values))).toBe(true);
  });

  it('is part of the owner commands too', () => {
    expect(commandSchema.safeParse(nutritionUpdate({ preferences: 'Vegan.' })).success).toBe(true);
  });

  it('refuses a patch with nothing in it and a patch with a field outside the nutrition profile', () => {
    expect(accepts(nutritionUpdate({}))).toBe(false);
    for (const field of [
      { displayName: 'Renamed' },
      { timezone: 'Europe/Paris' },
      { units: 'imperial' },
      { ftpWatts: 250 },
      { heartRateZones: { cycling: [], running: [] } },
      { weeklyAvailability: {} },
      { nutrition },
      { id: id(99) },
    ])
      expect(accepts(nutritionUpdate({ preferences: 'Vegan.', ...field }))).toBe(false);
  });

  it('refuses an empty product list, alone or beside another field', () => {
    expect(accepts(nutritionUpdate({ products: [] }))).toBe(false);
    expect(accepts(nutritionUpdate({ products: [], preferences: 'Vegan.' }))).toBe(false);
    expect(accepts(nutritionUpdate({ products: [gel] }))).toBe(true);
  });

  it('refuses profile.set from an agent, with or without nutrition', () => {
    expect(
      accepts({ action: 'profile.set', expectedRevision: 1, values: { preferences: 'x' } }),
    ).toBe(false);
    expect(accepts({ action: 'profile.set', expectedRevision: 1, values: { nutrition } })).toBe(
      false,
    );
  });

  it('needs the revision of the profile that was read', () => {
    for (const command of [
      { action: 'nutrition.update', values: { preferences: 'x' } },
      nutritionUpdate({ preferences: 'x' }, null as never),
      nutritionUpdate({ preferences: 'x' }, 0),
      nutritionUpdate({ preferences: 'x' }, 1.5),
    ])
      expect(accepts(command)).toBe(false);
  });

  it('refuses a product with a missing id, an unknown key or a missing field', () => {
    const { id: _id, ...withoutId } = gel;
    const { tolerance: _tolerance, ...withoutTolerance } = gel;
    for (const product of [withoutId, withoutTolerance, { ...gel, extra: true }, null])
      expect(accepts(nutritionUpdate({ products: [product] }))).toBe(false);
  });

  it('refuses a blank name after trimming, and trims a name it accepts', () => {
    for (const name of ['', '   ', '\n\t'])
      expect(accepts(nutritionUpdate({ products: [{ ...gel, name }] }))).toBe(false);
    expect(accepts(nutritionUpdate({ products: [{ ...gel, name: 'x'.repeat(256) }] }))).toBe(false);
    const parsed = agentCommandSchema.parse(
      nutritionUpdate({ products: [{ ...gel, name: '  Gel  ' }] }),
    );
    expect(parsed.action === 'nutrition.update' && parsed.values.products?.[0]?.name).toBe('Gel');
  });

  it.each(Object.entries(nutritionAmountMaximums))(
    'accepts a %s of zero and of %s and refuses a negative, a NaN, an infinite and an absurdly large one',
    (name, maximum) => {
      const product = (value: unknown) =>
        nutritionUpdate({ products: [{ ...gel, [name]: value }] });
      for (const value of [0, maximum, null]) expect(accepts(product(value))).toBe(true);
      for (const value of [-1, -0.01, NaN, Infinity, maximum + 1, 1e12, '30'])
        expect(accepts(product(value))).toBe(false);
    },
  );

  it('refuses a carry capacity that is negative, a fraction, NaN or absurdly large', () => {
    for (const value of [-1, 0.5, NaN, 20001, 1e12])
      expect(accepts(nutritionUpdate({ carryCapacityMillilitres: value }))).toBe(false);
    expect(accepts(nutritionUpdate({ carryCapacityMillilitres: 20000 }))).toBe(true);
  });

  it('refuses preferences above 2000 characters', () => {
    expect(accepts(nutritionUpdate({ preferences: 'x'.repeat(2000) }))).toBe(true);
    expect(accepts(nutritionUpdate({ preferences: 'x'.repeat(2001) }))).toBe(false);
  });

  it.each(['usualPerHour', 'goalPerHour'])(
    'refuses a %s with a negative, NaN, absurdly large, missing or extra amount',
    (key) => {
      const maximums = {
        carbohydrateGrams: raceNutritionMaximums.carbohydrateGramsPerHour,
        fluidMillilitres: raceNutritionMaximums.fluidMillilitresPerHour,
        sodiumMilligrams: raceNutritionMaximums.sodiumMilligramsPerHour,
      };
      for (const [name, maximum] of Object.entries(maximums)) {
        const hourly = (value: unknown) =>
          nutritionUpdate({ [key]: { ...perHour, [name]: value } });
        expect(accepts(hourly(maximum))).toBe(true);
        for (const value of [-1, NaN, maximum + 1, 1e12])
          expect(accepts(hourly(value))).toBe(false);
      }
      const { sodiumMilligrams: _sodium, ...incomplete } = perHour;
      expect(accepts(nutritionUpdate({ [key]: incomplete }))).toBe(false);
      expect(accepts(nutritionUpdate({ [key]: { ...perHour, caffeineMilligrams: 0 } }))).toBe(
        false,
      );
      expect(accepts(nutritionUpdate({ [key]: null }))).toBe(false);
    },
  );

  it('refuses the same product id twice in one command and more than 50 products', () => {
    expect(accepts(nutritionUpdate({ products: [gel, { ...drink, id: gel.id }] }))).toBe(false);
    const products = (count: number) =>
      Array.from({ length: count }, (_, index) => ({ ...gel, id: id(100 + index) }));
    expect(accepts(nutritionUpdate({ products: products(50) }))).toBe(true);
    expect(accepts(nutritionUpdate({ products: products(51) }))).toBe(false);
  });
});

describe('nutrition.update in the engine', () => {
  it('adds the first product to a profile without nutrition and fills the rest with unknowns', () => {
    const state = run(withoutNutrition, [nutritionUpdate({ products: [gel] })]).state;
    expect(state.profile!.nutrition).toEqual({
      products: [gel],
      carryCapacityMillilitres: null,
      preferences: '',
    });
    expect(state.profile!.revision).toBe(2);
    expect({ ...state.profile, nutrition: undefined, revision: 1 }).toEqual({
      ...withoutNutrition.profile,
      nutrition: undefined,
    });
  });

  it('adds a product after the saved ones and keeps them', () => {
    const bar = { ...gel, id: id(12), name: 'Synthetic rice bar', kind: 'food' as const };
    expect(savedNutrition(withNutrition, [nutritionUpdate({ products: [bar] })])).toEqual({
      ...nutrition,
      products: [gel, drink, bar],
    });
  });

  it('replaces a product by id in the same place and leaves the others as they are', () => {
    const richer = { ...gel, carbohydrateGrams: 45, tolerance: 'mild' as const };
    expect(savedNutrition(withNutrition, [nutritionUpdate({ products: [richer] })])).toEqual({
      ...nutrition,
      products: [richer, drink],
    });
  });

  it('keeps the products it does not mention when it changes another field', () => {
    expect(
      savedNutrition(withNutrition, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]),
    ).toEqual({
      ...nutrition,
      carryCapacityMillilitres: 1500,
    });
    expect(savedNutrition(withNutrition, [nutritionUpdate({ preferences: '' })]).products).toEqual([
      gel,
      drink,
    ]);
  });

  it('sets usualPerHour and goalPerHour in separate commands', () => {
    const usual = savedNutrition(withNutrition, [nutritionUpdate({ usualPerHour: perHour })]);
    expect(usual).toEqual({ ...nutrition, usualPerHour: perHour });
    const goal = { carbohydrateGrams: 70, fluidMillilitres: 600, sodiumMilligrams: null };
    const both = savedNutrition(
      run(withNutrition, [nutritionUpdate({ usualPerHour: perHour })]).state,
      [nutritionUpdate({ goalPerHour: goal }, 2)],
    );
    expect(both).toEqual({ ...nutrition, usualPerHour: perHour, goalPerHour: goal });
  });

  it('removes an hourly set whose amounts are all unknown, as Settings does, and keeps a set with one known amount', () => {
    const unknownAmounts = {
      carbohydrateGrams: null,
      fluidMillilitres: null,
      sodiumMilligrams: null,
    };
    const withSets = saveProfile({
      nutrition: { ...nutrition, usualPerHour: perHour, goalPerHour: perHour },
    });
    const cleared = savedNutrition(withSets, [nutritionUpdate({ usualPerHour: unknownAmounts })]);
    expect(cleared).not.toHaveProperty('usualPerHour');
    expect(cleared.goalPerHour).toEqual(perHour);
    const partly = { ...unknownAmounts, carbohydrateGrams: 60 };
    expect(
      savedNutrition(withSets, [nutritionUpdate({ goalPerHour: partly })]).goalPerHour,
    ).toEqual(partly);
    const neverSet = run(withNutrition, [nutritionUpdate({ goalPerHour: unknownAmounts })]);
    expect(neverSet.state.profile!.nutrition).not.toHaveProperty('goalPerHour');
    expect(neverSet.changes).toEqual([]);
    const withProduct = savedNutrition(withNutrition, [
      nutritionUpdate({
        products: [{ ...gel, carbohydrateGrams: 25 }],
        usualPerHour: unknownAmounts,
      }),
    ]);
    expect(withProduct).not.toHaveProperty('usualPerHour');
    expect(withProduct.products[0]!.carbohydrateGrams).toBe(25);
  });

  it('leaves a profile without nutrition as it is when the command sets nothing but the defaults', () => {
    const unknownAmounts = {
      carbohydrateGrams: null,
      fluidMillilitres: null,
      sodiumMilligrams: null,
    };
    for (const values of [
      { carryCapacityMillilitres: null },
      { preferences: '' },
      { usualPerHour: unknownAmounts },
      { carryCapacityMillilitres: null, preferences: '', goalPerHour: unknownAmounts },
    ]) {
      const result = run(withoutNutrition, [nutritionUpdate(values)]);
      expect(result.state.profile).not.toHaveProperty('nutrition');
      expect(result.state.profile!.revision).toBe(1);
      expect(result.changes).toEqual([]);
    }
    for (const values of [{ carryCapacityMillilitres: 0 }, { preferences: 'Vegan.' }])
      expect(run(withoutNutrition, [nutritionUpdate(values)]).changes).toHaveLength(1);
  });

  it('lets a later command of the same proposal change what an earlier one added', () => {
    const renamed = { ...gel, name: 'Synthetic lemon gel' };
    const bar = { ...gel, id: id(12), name: 'Synthetic rice bar' };
    const saved = savedNutrition(withNutrition, [
      nutritionUpdate({ products: [bar] }),
      nutritionUpdate({ products: [{ ...bar, carbohydrateGrams: 25 }, renamed] }),
    ]);
    expect(saved.products).toEqual([renamed, drink, { ...bar, carbohydrateGrams: 25 }]);
  });

  it('makes one profile change for two commands, and none when the values are the same', () => {
    const changed = run(withNutrition, [
      nutritionUpdate({ carryCapacityMillilitres: 1500 }),
      nutritionUpdate({ preferences: 'Vegetarian.' }),
    ]);
    expect(changed.changes).toHaveLength(1);
    expect(changed.changes[0]).toMatchObject({ entity: 'profile', before: { revision: 1 } });
    expect(changed.state.profile!.revision).toBe(2);
    const replayed = run(withNutrition, [
      nutritionUpdate({ products: [gel, drink], preferences: 'Vegan.' }),
    ]);
    expect(replayed.changes).toEqual([]);
    expect(replayed.state.profile!.revision).toBe(1);
  });

  it('refuses a stale profile revision, also for a later command of the same proposal', () => {
    refusesWhenRun(withNutrition, [nutritionUpdate({ preferences: 'x' }, 2)], /changed/);
    refusesWhenRun(
      withNutrition,
      [nutritionUpdate({ preferences: 'x' }, 1), nutritionUpdate({ preferences: 'y' }, 2)],
      /changed/,
    );
    const afterOwnerSave = applyCommands(
      withNutrition,
      [{ action: 'profile.set', expectedRevision: 1, values: { goals: 'Finish.' } }],
      { actor: 'owner' },
    ).state;
    refusesWhenRun(afterOwnerSave, [nutritionUpdate({ preferences: 'x' }, 1)], /changed/);
  });

  it('refuses when no profile is saved', () => {
    refusesWhenRun(
      emptyWorkspace(),
      [nutritionUpdate({ preferences: 'x' })],
      /Save the athlete profile/,
    );
  });

  it('refuses a name another product already has, ignoring case and extra spaces', () => {
    for (const name of ['synthetic DRINK mix', '  Synthetic   drink mix ', 'Synthetic drink mix'])
      refusesWhenRun(
        withNutrition,
        [nutritionUpdate({ products: [{ ...gel, id: id(12), name }] })],
        /already named/,
      );
    refusesWhenRun(
      withNutrition,
      [nutritionUpdate({ products: [{ ...gel, name: 'Synthetic drink mix' }] })],
      /already named/,
    );
  });

  it('treats an accented name written two ways as one name', () => {
    const composed = 'Caf\u00e9 gel';
    const decomposed = 'Cafe\u0301 gel';
    const withAccent = saveProfile({
      nutrition: { ...nutrition, products: [{ ...gel, name: composed }] },
    });
    refusesWhenRun(
      withAccent,
      [nutritionUpdate({ products: [{ ...drink, name: decomposed }] })],
      /already named/,
    );
  });

  it('refuses two new products with the same name in one command or in two', () => {
    const first = { ...gel, id: id(12), name: 'Synthetic rice bar' };
    const second = { ...gel, id: id(13), name: 'synthetic rice bar' };
    refusesWhenRun(
      withNutrition,
      [nutritionUpdate({ products: [first, second] })],
      /already named/,
    );
    refusesWhenRun(
      withNutrition,
      [nutritionUpdate({ products: [first] }), nutritionUpdate({ products: [second] })],
      /already named/,
    );
  });

  it('accepts a product that keeps its own name and two products that swap their names', () => {
    expect(
      savedNutrition(withNutrition, [
        nutritionUpdate({ products: [{ ...gel, carbohydrateGrams: 25 }] }),
      ]).products[0]!.carbohydrateGrams,
    ).toBe(25);
    const swapped = savedNutrition(withNutrition, [
      nutritionUpdate({
        products: [
          { ...gel, name: drink.name },
          { ...drink, name: gel.name },
        ],
      }),
    ]);
    expect(swapped.products.map((product) => product.name)).toEqual([drink.name, gel.name]);
  });

  it('accepts a duplicate that was already saved when the command does not touch either', () => {
    const duplicated = saveProfile({
      nutrition: { ...nutrition, products: [gel, { ...drink, name: gel.name }] },
    });
    expect(
      savedNutrition(duplicated, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]).products,
    ).toEqual(duplicated.profile!.nutrition!.products);
  });

  it('refuses more than 50 products once the new ones are added', () => {
    const many = (from: number, count: number) =>
      Array.from({ length: count }, (_, index) => ({
        ...gel,
        id: id(from + index),
        name: `Synthetic product ${from + index}`,
      }));
    const full = saveProfile({ nutrition: { ...nutrition, products: many(200, 49) } });
    expect(
      savedNutrition(full, [nutritionUpdate({ products: many(300, 1) })]).products,
    ).toHaveLength(50);
    expect(() => run(full, [nutritionUpdate({ products: many(300, 2) })])).toThrow();
  });

  it('leaves every other field of the profile alone', () => {
    const owner = saveProfile({
      nutrition,
      goals: 'Finish.',
      ftpWatts: 250,
      timezone: 'Europe/Paris',
    });
    const next = run(owner, [nutritionUpdate({ preferences: 'x' })]).state.profile!;
    const { nutrition: _next, revision: nextRevision, ...nextOthers } = next;
    const { nutrition: _previous, revision: previousRevision, ...previousOthers } = owner.profile!;
    expect(nextOthers).toEqual(previousOthers);
    expect(nextRevision).toBe(previousRevision + 1);
  });
});

const scope = (values: Partial<PlanningScope> = {}): PlanningScope => ({
  from: '2026-11-01',
  to: '2027-06-30',
  includeNotes: false,
  raceIds: [raceId],
  ...values,
});
const profileChange = (command: AgentCommand): EntityChange => {
  const { changes } = run(withNutrition, [command]);
  return changes[0]!;
};

describe('nutrition changes permission', () => {
  const check = (
    planning: PlanningScope,
    command: AgentCommand = nutritionUpdate({ preferences: 'x' }),
  ) => {
    const result = run(withNutrition, [command]);
    assertBounded(result.changes, withNutrition, result.state, planning, [command]);
  };

  it('refuses a nutrition change without the permission, with it false, and on an old grant', () => {
    for (const planning of [
      scope(),
      scope({ allowNutritionChanges: false }),
      scope({ allowPhaseChanges: true, allowEventCreation: true, includeRehearsals: true }),
    ])
      expect(() => check(planning)).toThrowError(/does not allow nutrition changes/);
  });

  it('accepts products, carry capacity and hourly amounts when the grant allows nutrition changes', () => {
    for (const command of [
      nutritionUpdate({ products: [{ ...gel, carbohydrateGrams: 25 }] }),
      nutritionUpdate({ carryCapacityMillilitres: 1500 }),
      nutritionUpdate({ usualPerHour: perHour }),
    ])
      expect(() => check(scope({ allowNutritionChanges: true }), command)).not.toThrow();
  });

  it('answers 403 when the grant lacks the permission', () => {
    expect(() => check(scope())).toThrowError(expect.objectContaining({ status: 403 }));
    expect(profileChange(nutritionUpdate({ preferences: 'x' })).entity).toBe('profile');
  });

  it('is only valid for a race connection', () => {
    const planning = { from: '2026-11-01', to: '2027-06-30' };
    for (const allowNutritionChanges of [true, false])
      expect(planningScopeSchema.safeParse({ ...planning, allowNutritionChanges }).success).toBe(
        false,
      );
    expect(
      planningScopeSchema.parse({ ...planning, raceIds: [raceId], allowNutritionChanges: true })
        .allowNutritionChanges,
    ).toBe(true);
  });

  it('leaves a saved scope without the permission as it is', () => {
    const saved = { version: 2, history: null, planning: { ...scope(), includeRehearsals: true } };
    const parsed = grantScopeSchema.parse(saved);
    expect(parsed).toEqual(saved);
    expect(JSON.stringify(parsed)).not.toContain('allowNutritionChanges');
  });

  it('says in words what the connection can change', () => {
    const lines = (planning: PlanningScope) =>
      describeAgentAccess(grantScopeSchema.parse({ version: 2, history: null, planning }));
    expect(lines(scope())).toContain('Change nutrition settings: not permitted.');
    expect(lines(scope({ allowNutritionChanges: false }))).toContain(
      'Change nutrition settings: not permitted.',
    );
    const permitted = lines(scope({ allowNutritionChanges: true })).find((line) =>
      line.startsWith('Change nutrition settings'),
    );
    expect(permitted).toMatch(/permitted, to add or change products, carry capacity, preferences/);
    expect(permitted).toMatch(/hourly amounts/);
    expect(permitted).toMatch(/\(never to remove a product\)/);
  });
});

describe('products named by a race plan in the same proposal', () => {
  const bar = { ...gel, id: id(12), name: 'Synthetic rice bar' };
  const racePlan = (productId: string, where: 'dropBag' | 'schedule'): CommandInput =>
    ({
      action: 'racePlan.create',
      values: {
        id: id(20),
        eventId: raceId,
        courseId: null,
        ...(where === 'dropBag'
          ? {
              stations: [
                {
                  id: id(30),
                  name: 'Synthetic hut',
                  distanceMeters: 9000,
                  cutoff: null,
                  stopSeconds: 300,
                  water: true,
                  food: '',
                  dropBag: [{ productId, servings: 1 }],
                  action: '',
                },
              ],
            }
          : {
              nutrition: {
                ...emptyRaceNutrition,
                schedule: [{ productId, servings: 1, everyMinutes: 30 }],
              },
            }),
      },
    }) as CommandInput;
  const known = (commands: CommandInput[]) =>
    assertKnownProducts(commands as Command[], withNutrition);

  it.each(['dropBag', 'schedule'] as const)(
    'refuses a %s bundled with nutrition settings, in either order',
    (where) => {
      const added = nutritionUpdate({ products: [bar] }) as Command;
      expect(() => known([added, racePlan(bar.id, where)])).toThrowError(
        expect.objectContaining({ code: 'forbidden' }),
      );
      expect(() => known([racePlan(bar.id, where), added])).toThrowError(
        expect.objectContaining({ code: 'forbidden' }),
      );
    },
  );

  it.each(['dropBag', 'schedule'] as const)(
    'refuses a %s naming a product that nothing in the proposal adds',
    (where) => {
      expect(() => known([racePlan(bar.id, where)])).toThrowError(
        expect.objectContaining({ code: 'unknown_product' }),
      );
      expect(() =>
        known([
          nutritionUpdate({ products: [{ ...bar, id: id(13) }] }) as Command,
          racePlan(bar.id, where),
        ]),
      ).toThrowError(expect.objectContaining({ code: 'forbidden' }));
    },
  );

  it('still accepts the products the profile already has', () => {
    expect(() => known([racePlan(gel.id, 'schedule')])).not.toThrow();
  });

  it('tells the agent how to add the product', () => {
    expect(() => known([racePlan(bar.id, 'schedule')])).toThrowError(/nutrition\.update/);
  });
});
