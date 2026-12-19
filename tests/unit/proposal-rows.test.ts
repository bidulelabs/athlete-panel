import { describe, expect, it } from 'vitest';
import { emptyRaceNutrition, emptyWorkspace, type CommandInput } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  namesById,
  noProposalNames,
  type ProposalNames,
} from '../../plugins/agent-bridge/proposal-weeks';
import { proposalRows } from '../../plugins/agent-bridge/proposal-diff';
import {
  changeTitle,
  changeType,
  matchesChange,
  typeLabels,
  undatedGroupTitle,
} from '../../plugins/agent-bridge/proposal-presentation';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const raceId = id(1);
const productId = id(40);
const withRace = applyCommands(
  emptyWorkspace(),
  [
    {
      action: 'event.create',
      values: { id: raceId, title: 'Synthetic race', kind: 'race', date: '2027-06-20' },
    },
  ],
  { actor: 'owner' },
).state;
const proposeRacePlan = (values: Record<string, unknown>) =>
  applyCommands(
    withRace,
    [
      {
        action: 'racePlan.create',
        values: {
          id: id(10),
          eventId: raceId,
          courseId: null,
          briefing: '',
          pacing: [],
          assumptions: [],
          openQuestions: [],
          ...values,
        },
      },
    ] as CommandInput[],
    { actor: 'agent' },
  ).changes[0]!;
const rowsOf = (values: Record<string, unknown>, names: ProposalNames = noProposalNames) =>
  proposalRows(proposeRacePlan(values), 'metric', names);

describe('review rows of a new race plan', () => {
  it('shows no row for a field the plan leaves empty', () => {
    const fields = rowsOf({ briefing: 'Start easy.' }).map((row) => row.field);
    expect(fields).toContain('Briefing');
    expect(fields).not.toContain('Start time');
    expect(fields).not.toContain('Aid stations');
    expect(fields).not.toContain('Nutrition · Breakfast');
    expect(fields.filter((field) => field.startsWith('Nutrition · Targets'))).toEqual([]);
  });

  it('shows the products by name and the targets with their unit', () => {
    const rows = rowsOf(
      {
        stations: [
          {
            name: 'Synthetic station',
            distanceMeters: 9000,
            cutoff: null,
            stopSeconds: 300,
            water: true,
            food: '',
            dropBag: [{ productId, servings: 2 }],
            action: '',
          },
        ].map((station) => ({ ...station, id: id(30) })),
        nutrition: {
          ...emptyRaceNutrition,
          targets: { ...emptyRaceNutrition.targets, carbohydrateGramsPerHour: 60 },
          schedule: [{ productId, servings: 1, everyMinutes: 30 }],
        },
      },
      { ...noProposalNames, productsAfter: { [productId]: 'Synthetic gel' } },
    );
    const text = rows.map((row) => `${row.field}: ${row.after}`);
    expect(text).toContain('Nutrition · Targets · Carbohydrate: 60 g per hour');
    expect(text).toContain('Nutrition · Food schedule · Row 1: Synthetic gel, every 30 min');
    expect(text).toContain('Aid stations · Aid station 1: Synthetic station, 9 km');
    expect(rows.find((row) => row.field === 'Aid stations · Aid station 1')?.fields).toContainEqual(
      {
        field: 'Drop bag · Item 1 · Product',
        value: 'Synthetic gel',
      },
    );
    expect(JSON.stringify(rows)).not.toContain(productId);
    expect(JSON.stringify(rows)).not.toContain(id(30));
  });

  it('names a product that is no longer in the profile', () => {
    const rows = rowsOf({
      nutrition: {
        ...emptyRaceNutrition,
        schedule: [{ productId, servings: 1, everyMinutes: 30 }],
      },
    });
    expect(rows.map((row) => row.after)).toContain(
      'Product no longer in your profile, every 30 min',
    );
  });

  it('shows the race and session titles instead of their ids', () => {
    const racePlanRows = rowsOf(
      {},
      { ...noProposalNames, records: { [raceId]: 'Synthetic race' } },
    );
    expect(racePlanRows).toContainEqual(
      expect.objectContaining({ field: 'Race', after: 'Synthetic race' }),
    );
    const rehearsalRows = proposalRows(
      {
        entity: 'rehearsal',
        id: id(60),
        before: { id: id(60), eventId: raceId, workoutId: id(61) },
        after: { id: id(60), eventId: raceId, workoutId: id(61) },
      } as never,
      'metric',
      { ...noProposalNames, records: { [raceId]: 'Synthetic race', [id(61)]: 'Long trail' } },
    );
    expect(rehearsalRows).toEqual([]);
    const changedSession = proposalRows(
      {
        entity: 'rehearsal',
        id: id(60),
        before: { id: id(60), eventId: raceId, workoutId: id(61) },
        after: { id: id(60), eventId: raceId, workoutId: id(62) },
      } as never,
      'metric',
      { ...noProposalNames, records: { [id(61)]: 'Long trail', [id(62)]: 'Short trail' } },
    );
    expect(changedSession).toEqual([
      { field: 'Session', before: 'Long trail', after: 'Short trail' },
    ]);
  });

  it('shows a pace target as minutes and seconds in the athlete unit', () => {
    const paceRows = (units: 'metric' | 'imperial') =>
      proposalRows(
        {
          entity: 'workout',
          id: id(70),
          before: {
            id: id(70),
            title: 'Tempo',
            steps: [
              {
                kind: 'work',
                durationSeconds: 600,
                target: { kind: 'paceSecondsPerKilometer', min: 300, max: 330 },
              },
            ],
          },
          after: {
            id: id(70),
            title: 'Tempo',
            steps: [
              {
                kind: 'work',
                durationSeconds: 600,
                target: { kind: 'paceSecondsPerKilometer', min: 285, max: 330 },
              },
            ],
          },
        } as never,
        units,
      );
    expect(paceRows('metric')).toEqual([
      expect.objectContaining({ before: '5:00 / km', after: '4:45 / km' }),
    ]);
    expect(paceRows('imperial')).toEqual([
      expect.objectContaining({ before: '8:03 / mi', after: '7:39 / mi' }),
    ]);
  });

  it('keeps a changed pace bound visible when whole seconds would show the same text', () => {
    const rows = (min: { before: number; after: number }, units: 'metric' | 'imperial') =>
      proposalRows(
        {
          entity: 'workout',
          id: id(71),
          before: {
            id: id(71),
            steps: [
              {
                kind: 'work',
                durationSeconds: 600,
                target: { kind: 'paceSecondsPerKilometer', min: min.before, max: 400 },
              },
            ],
          },
          after: {
            id: id(71),
            steps: [
              {
                kind: 'work',
                durationSeconds: 600,
                target: { kind: 'paceSecondsPerKilometer', min: min.after, max: 400 },
              },
            ],
          },
        } as never,
        units,
      );
    expect(rows({ before: 298, after: 480 / 1.609344 }, 'imperial')).toEqual([
      expect.objectContaining({ before: '7:59.6 / mi', after: '8:00.0 / mi' }),
    ]);
    expect(rows({ before: 330, after: 330.04 }, 'metric')).toEqual([
      expect.objectContaining({ before: '330 s/km', after: '330.04 s/km' }),
    ]);
  });

  it('keeps visible an update that clears a text and a list', () => {
    const rows = proposalRows(
      {
        entity: 'racePlan',
        id: id(10),
        before: { id: id(10), briefing: 'Start easy.', openQuestions: ['Weather?'] },
        after: { id: id(10), briefing: '', openQuestions: [] },
      } as never,
      'metric',
    );
    expect(rows).toEqual([
      { field: 'Briefing', before: 'Start easy.', after: 'Empty' },
      { field: 'Open questions · Open question 1', before: 'Weather?', after: 'Not present' },
    ]);
  });
});

describe('review of a fueling rehearsal in the context changes', () => {
  it('has a label and a title', () => {
    expect(typeLabels.rehearsal).toBe('Fueling rehearsal');
    expect(
      changeTitle({ entity: 'rehearsal', id: id(50), before: null, after: null } as never),
    ).toBe('Fueling rehearsal');
  });
});

describe('review of a product when the profile was not shared', () => {
  it('shows the fallback name given by the caller', () => {
    const change = proposeRacePlan({
      nutrition: {
        ...emptyRaceNutrition,
        schedule: [{ productId, servings: 1, everyMinutes: 30 }],
      },
    });
    const rows = proposalRows(change, 'metric', noProposalNames, 'Unknown product');
    expect(rows.map((row) => row.after)).toContain('Unknown product, every 30 min');
    expect(JSON.stringify(rows)).not.toContain('Product no longer in your profile');
  });
});

describe('review of a schedule swapping two products with the same name', () => {
  it('shows a different product before and after', () => {
    const small = id(41);
    const large = id(42);
    const names = namesById(
      {
        plans: [],
        events: [],
        workouts: [],
        profile: {
          nutrition: {
            products: [
              { id: small, name: 'Orchard gel', kind: 'gel', carbohydrateGrams: 30 },
              { id: large, name: 'Orchard gel', kind: 'gel', carbohydrateGrams: 45 },
            ],
          },
        },
      },
      [],
    );
    const row = (productId: string) => ({ productId, servings: 1, everyMinutes: 30 });
    const rows = proposalRows(
      {
        entity: 'racePlan',
        id: id(10),
        before: { id: id(10), nutrition: { schedule: [row(small)] } },
        after: { id: id(10), nutrition: { schedule: [row(large)] } },
      } as never,
      'metric',
      names,
    );
    expect(rows).toEqual([
      {
        field: 'Nutrition · Food schedule · Row 1 · Product',
        before: 'Orchard gel (30 g carbs)',
        after: 'Orchard gel (45 g carbs)',
      },
    ]);
  });
});

describe('review rows of a nutrition change', () => {
  const gel = {
    id: id(41),
    name: 'Synthetic citrus gel',
    kind: 'gel' as const,
    carbohydrateGrams: 30,
    fluidMillilitres: null,
    sodiumMilligrams: 50,
    caffeineMilligrams: 0,
    source: 'label' as const,
    tolerance: 'comfortable' as const,
  };
  const drink = {
    ...gel,
    id: id(42),
    name: 'Synthetic drink mix',
    kind: 'drink' as const,
    carbohydrateGrams: 40,
    fluidMillilitres: 500,
  };
  const usual = { carbohydrateGrams: 40, fluidMillilitres: 600, sodiumMilligrams: 0 };
  const saved = applyCommands(
    emptyWorkspace(),
    [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: {
          displayName: 'Synthetic owner',
          nutrition: {
            products: [gel, drink],
            carryCapacityMillilitres: 1000,
            preferences: 'Vegan.',
            usualPerHour: usual,
          },
        },
      },
    ],
    { actor: 'owner' },
  ).state;
  const changeOf = (values: Record<string, unknown>) =>
    applyCommands(
      saved,
      [{ action: 'nutrition.update', expectedRevision: 1, values }] as CommandInput[],
      { actor: 'agent' },
    ).changes[0]!;
  const rows = (values: Record<string, unknown>) =>
    proposalRows(changeOf(values)).map((row) => [row.field, row.before, row.after]);

  it('names the changed product and gives each amount its unit', () => {
    expect(rows({ products: [{ ...drink, carbohydrateGrams: 45 }] })).toEqual([
      ['Nutrition · Products · Product 2 (Synthetic drink mix) · Carbohydrate', '40 g', '45 g'],
    ]);
  });

  it('shows a new product as one row, with every field in a fold and no id', () => {
    const bar = { ...gel, id: id(43), name: 'Synthetic rice bar', kind: 'food' as const };
    const added = proposalRows(changeOf({ products: [bar] }));
    expect(added.map((row) => [row.field, row.before, row.after])).toEqual([
      [
        'Nutrition · Products · Product 3 (Synthetic rice bar)',
        'Not present',
        'Food, 30 g carbohydrate',
      ],
    ]);
    expect(added[0]!.fields).toEqual([
      { field: 'Name', value: bar.name },
      { field: 'Type', value: 'Food' },
      { field: 'Carbohydrate', value: '30 g' },
      { field: 'Sodium', value: '50 mg' },
      { field: 'Caffeine', value: '0 mg' },
      { field: 'Source', value: 'label' },
      { field: 'Tolerance', value: 'comfortable' },
    ]);
    expect(JSON.stringify(added)).not.toContain(bar.id);
  });

  it('keeps the name of each product when two change in one proposal', () => {
    expect(
      rows({
        products: [
          { ...gel, tolerance: 'poor' },
          { ...drink, fluidMillilitres: null },
        ],
      }),
    ).toEqual([
      [
        'Nutrition · Products · Product 1 (Synthetic citrus gel) · Tolerance',
        'comfortable',
        'poor',
      ],
      ['Nutrition · Products · Product 2 (Synthetic drink mix) · Fluid', '500 ml', 'Unknown'],
    ]);
  });

  it('shows the carry capacity, unknown included, and the preferences', () => {
    expect(rows({ carryCapacityMillilitres: 1500, preferences: 'No dairy.' })).toEqual([
      ['Nutrition · Carry capacity', '1000 ml', '1500 ml'],
      ['Nutrition · Preferences', 'Vegan.', 'No dairy.'],
    ]);
    expect(rows({ carryCapacityMillilitres: null })).toEqual([
      ['Nutrition · Carry capacity', '1000 ml', 'Unknown'],
    ]);
    expect(rows({ preferences: '' })).toEqual([['Nutrition · Preferences', 'Vegan.', 'Empty']]);
  });

  it('shows the hourly amounts per hour, a known zero as a zero, and a usual or goal block that was not there before', () => {
    expect(
      rows({
        usualPerHour: { carbohydrateGrams: 50, fluidMillilitres: null, sodiumMilligrams: 0 },
      }),
    ).toEqual([
      ['Nutrition · Usual per hour · Carbohydrate', '40 g per hour', '50 g per hour'],
      ['Nutrition · Usual per hour · Fluid', '600 ml per hour', 'Unknown'],
    ]);
    expect(
      rows({ goalPerHour: { carbohydrateGrams: 70, fluidMillilitres: null, sodiumMilligrams: 0 } }),
    ).toEqual([
      ['Nutrition · Goal per hour · Carbohydrate', 'Not present', '70 g per hour'],
      ['Nutrition · Goal per hour · Sodium', 'Not present', '0 mg per hour'],
    ]);
  });

  it('shows nothing for the profile fields it did not change, and no id or revision', () => {
    const shown = rows({ preferences: 'No dairy.' }).map(([field]) => field);
    expect(shown).toEqual(['Nutrition · Preferences']);
  });

  it('is titled Nutrition settings, and Profile when other fields changed too', () => {
    expect(changeTitle(changeOf({ preferences: 'No dairy.' }))).toBe('Nutrition settings');
    const alsoTimezone = applyCommands(
      saved,
      [{ action: 'profile.set', expectedRevision: 1, values: { timezone: 'Europe/London' } }],
      { actor: 'owner' },
    ).changes[0]!;
    expect(changeTitle(alsoTimezone)).toBe('Profile');
  });

  it('uses a specific profile title only when just that section changed', () => {
    const coaching = {
      action: 'coachingPreferences.update',
      expectedRevision: 1,
      values: { ambition: 'ambitious' },
    } as const;
    const updated = applyCommands(saved, [coaching], { actor: 'owner' });
    expect(changeTitle(updated.changes[0]!)).toBe('Coaching preferences');
    const nutrition = {
      action: 'nutrition.update',
      expectedRevision: 2,
      values: { preferences: 'No dairy.' },
    } as const;
    const title = (commands: CommandInput[]) =>
      changeTitle(applyCommands(updated.state, commands, { actor: 'owner' }).changes[0]!);
    expect(title([nutrition])).toBe('Nutrition settings');
    expect(
      title([
        { action: 'profile.set', expectedRevision: 2, values: { timezone: 'Europe/London' } },
      ]),
    ).toBe('Profile');
    const variety = { ...coaching, expectedRevision: 2, values: { variety: 'frequent' as const } };
    expect(title([variety])).toBe('Coaching preferences');
    expect(title([nutrition, variety])).toBe('Profile');
  });

  it('is titled Nutrition settings when the profile lists its fields in another order', () => {
    const reversedKeys = (value: unknown): unknown =>
      value && typeof value === 'object' && !Array.isArray(value)
        ? Object.fromEntries(
            Object.entries(value)
              .reverse()
              .map(([key, nested]) => [key, reversedKeys(nested)]),
          )
        : value;
    const change = changeOf({ preferences: 'No dairy.' });
    expect(changeTitle({ ...change, after: reversedKeys(change.after) } as never)).toBe(
      'Nutrition settings',
    );
  });

  it('is found by searching for Nutrition and not by an unrelated word', () => {
    const change = changeOf({ preferences: 'No dairy.' }) as never;
    expect(matchesChange(change, 'nutrition', '', '')).toBe(true);
    expect(matchesChange(change, 'zwift', '', '')).toBe(false);
  });
});

describe('group title of changes with no date', () => {
  const change = (entity: string) =>
    ({
      entity,
      id: id(1),
      before: {},
      after: entity === 'profile' ? { nutrition: { preferences: 'Vegan.' } } : {},
    }) as never;
  it('groups injury changes under Injuries', () => {
    expect(undatedGroupTitle([change('injury'), change('injury')])).toBe('Injuries');
  });

  it('names the race plan, the nutrition settings or both, and Plans for anything else', () => {
    expect(undatedGroupTitle([change('racePlan')])).toBe('Race plan');
    expect(undatedGroupTitle([change('profile')])).toBe('Nutrition settings');
    expect(undatedGroupTitle([change('racePlan'), change('profile'), change('racePlan')])).toBe(
      'Race plan · Nutrition settings',
    );
    expect(undatedGroupTitle([change('raceScenario')])).toBe('Race scenarios');
    expect(undatedGroupTitle([change('racePlan'), change('raceScenario')])).toBe(
      'Race plan · Race scenarios',
    );
    expect(undatedGroupTitle([change('plan')])).toBe('Plans');
    expect(undatedGroupTitle([change('profile'), change('plan')])).toBe('Plans');
  });
});

describe('a race scenario in a proposal', () => {
  it('is titled by its name and typed as a race scenario', () => {
    const scenario = {
      entity: 'raceScenario',
      id: id(60),
      before: null,
      after: { id: id(60), name: 'Hot afternoon', eventId: raceId },
    } as never;
    expect(changeTitle(scenario)).toBe('Hot afternoon');
    expect(typeLabels[changeType(scenario)]).toBe('Race scenario');
  });
});

describe('product names in a proposal that adds products', () => {
  const bar = {
    id: id(43),
    name: 'Synthetic rice bar',
    kind: 'food',
    carbohydrateGrams: 30,
  };
  const workspace = (products: (typeof bar)[]) => ({
    plans: [],
    events: [],
    workouts: [],
    profile: { nutrition: { products } },
  });
  const profileChange = (products: (typeof bar)[], savedProducts: (typeof bar)[] | null = null) =>
    ({
      entity: 'profile',
      id: 'owner',
      before: savedProducts && { nutrition: { products: savedProducts } },
      after: { nutrition: { products } },
    }) as never;

  it('names a product the proposal adds, so a race plan row does not call it missing', () => {
    expect(namesById(workspace([]), [profileChange([bar])]).productsAfter[bar.id]).toBe(
      'Synthetic rice bar',
    );
    expect(namesById(workspace([]), []).productsAfter[bar.id]).toBeUndefined();
  });

  it('keeps naming the saved products the proposal does not touch', () => {
    const saved = { ...bar, id: id(44), name: 'Synthetic citrus gel' };
    const names = namesById(workspace([saved]), [profileChange([saved, bar], [saved])]);
    expect(names.productsBefore[saved.id]).toBe('Synthetic citrus gel');
    expect(names.productsBefore[bar.id]).toBeUndefined();
    expect(names.productsAfter[saved.id]).toBe('Synthetic citrus gel');
    expect(names.productsAfter[bar.id]).toBe('Synthetic rice bar');
  });

  it('keeps a product id that equals a plan id from replacing the title of that plan', () => {
    const planId = id(50);
    const workoutMove = {
      entity: 'workout',
      id: id(51),
      before: { id: id(51), schedule: { kind: 'plan', planId: id(52), day: 1 } },
      after: { id: id(51), schedule: { kind: 'plan', planId, day: 1 } },
    } as never;
    const sharingPlanId = { ...bar, id: planId };
    const names = namesById(
      {
        ...workspace([]),
        plans: [
          { id: planId, title: 'Base block' },
          { id: id(52), title: 'Other block' },
        ],
      },
      [profileChange([sharingPlanId])],
    );
    expect(names.records[planId]).toBe('Base block');
    expect(names.productsAfter[planId]).toBe('Synthetic rice bar');
    const rows = proposalRows(workoutMove, 'metric', names);
    expect(rows.map((row) => row.after)).not.toContain('Synthetic rice bar');
    expect(rows).toContainEqual({
      field: 'Schedule · Plan',
      before: 'Other block',
      after: 'Base block',
    });
  });

  it('shows the elevation gain of a completion in metres or feet', () => {
    const completion = (elevationGainMeters: number) => ({
      status: 'completed',
      source: 'manual',
      performedDate: '2026-10-25',
      elevationGainMeters,
    });
    const change = {
      entity: 'workout',
      id: id(51),
      before: { id: id(51), completion: null },
      after: { id: id(51), completion: completion(600) },
    } as never;
    const elevationRow = (units: 'metric' | 'imperial') =>
      proposalRows(change, units, noProposalNames).find((row) => /elevation/i.test(row.field));
    expect(elevationRow('metric')).toMatchObject({ after: '600 m' });
    expect(elevationRow('imperial')).toMatchObject({ after: '1968.504 ft' });
  });

  it('shows the name a product has now in Before and the name it gets in After', () => {
    const saved = { ...bar, id: id(44), name: 'Synthetic citrus gel' };
    const renamed = { ...saved, name: 'Synthetic lemon gel' };
    const names = namesById(workspace([saved]), [
      {
        entity: 'profile',
        id: 'owner',
        before: { nutrition: { products: [saved] } },
        after: { nutrition: { products: [renamed, bar] } },
      } as never,
    ]);
    const schedule = (productId: string) => ({ productId, servings: 1, everyMinutes: 30 });
    const rows = proposalRows(
      {
        entity: 'racePlan',
        id: id(10),
        before: { id: id(10), nutrition: { schedule: [schedule(saved.id)] } },
        after: { id: id(10), nutrition: { schedule: [schedule(bar.id)] } },
      } as never,
      'metric',
      names,
    );
    expect(rows).toEqual([
      {
        field: 'Nutrition · Food schedule · Row 1 · Product',
        before: 'Synthetic citrus gel',
        after: 'Synthetic rice bar',
      },
    ]);
    const sameProductRenamed = proposalRows(
      {
        entity: 'racePlan',
        id: id(10),
        before: { id: id(10), nutrition: { schedule: [schedule(saved.id)] } },
        after: { id: id(10), nutrition: { schedule: [{ ...schedule(saved.id), servings: 2 }] } },
      } as never,
      'metric',
      names,
    ).map((row) => row.after);
    expect(sameProductRenamed).not.toContain('Synthetic citrus gel');
  });

  it('keeps the name a product had before the proposal after the proposal is applied', () => {
    const saved = { ...bar, id: id(44), name: 'Synthetic citrus gel' };
    const renamed = { ...saved, name: 'Synthetic lemon gel' };
    const appliedWorkspace = workspace([renamed, bar]);
    const names = namesById(appliedWorkspace, [profileChange([renamed, bar], [saved])]);
    expect(names.productsBefore[saved.id]).toBe('Synthetic citrus gel');
    expect(names.productsBefore[bar.id]).toBeUndefined();
    expect(names.productsAfter[saved.id]).toBe('Synthetic lemon gel');
    expect(names.productsAfter[bar.id]).toBe('Synthetic rice bar');
    const schedule = (productId: string) => ({ productId, servings: 1, everyMinutes: 30 });
    expect(
      proposalRows(
        {
          entity: 'racePlan',
          id: id(10),
          before: { id: id(10), nutrition: { schedule: [schedule(saved.id)] } },
          after: { id: id(10), nutrition: { schedule: [schedule(bar.id)] } },
        } as never,
        'metric',
        names,
      ),
    ).toEqual([
      {
        field: 'Nutrition · Food schedule · Row 1 · Product',
        before: 'Synthetic citrus gel',
        after: 'Synthetic rice bar',
      },
    ]);
  });

  it('names no saved product in Before when the proposal creates the profile', () => {
    const names = namesById(workspace([bar]), [profileChange([bar])]);
    expect(names.productsBefore).toEqual({});
    expect(names.productsAfter[bar.id]).toBe('Synthetic rice bar');
  });
});

describe('review rows of an added or removed list item', () => {
  const station = (number: number, values: Record<string, unknown> = {}) => ({
    id: id(70 + number),
    name: `Synthetic station ${number}`,
    distanceMeters: number * 10000,
    stopSeconds: 300,
    water: true,
    dropBag: [],
    ...values,
  });
  const stationRows = (before: unknown[], after: unknown[]) =>
    proposalRows(
      {
        entity: 'racePlan',
        id: id(10),
        before: { id: id(10), stations: before },
        after: { id: id(10), stations: after },
      } as never,
      'metric',
    );

  it('shows a new station as one row with no id, and every field in the fold', () => {
    const rows = stationRows([], [station(1, { dropBag: [{ productId, servings: 2 }] })]);
    expect(rows).toEqual([
      {
        field: 'Aid stations · Aid station 1',
        before: 'Not present',
        after: 'Synthetic station 1, 10 km',
        fieldsSide: 'after',
        fields: [
          { field: 'Name', value: 'Synthetic station 1' },
          { field: 'Distance', value: '10 km' },
          { field: 'Planned stop', value: '5 min' },
          { field: 'Water', value: 'Yes' },
          { field: 'Drop bag · Item 1 · Product', value: 'Product no longer in your profile' },
          { field: 'Drop bag · Item 1 · Servings', value: '2' },
        ],
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain(id(71));
    expect(JSON.stringify(rows)).not.toContain(productId);
  });

  it('gives two new stations with the same name two rows, told apart by position and distance', () => {
    const rows = stationRows(
      [],
      [station(1, { name: 'Same name' }), station(2, { name: 'Same name' })],
    );
    expect(rows.map((row) => [row.field, row.after])).toEqual([
      ['Aid stations · Aid station 1', 'Same name, 10 km'],
      ['Aid stations · Aid station 2', 'Same name, 20 km'],
    ]);
  });

  it('keeps the field row of a station present on both sides', () => {
    const rows = stationRows([station(1)], [station(1, { stopSeconds: 600 })]);
    expect(rows).toEqual([
      { field: 'Aid stations · Aid station 1 · Planned stop', before: '5 min', after: '10 min' },
    ]);
  });

  it('shows a removed station as one row with its values in the fold', () => {
    const rows = stationRows([station(1), station(2)], [station(1)]);
    expect(rows).toEqual([
      {
        field: 'Aid stations · Aid station 2',
        before: 'Synthetic station 2, 20 km',
        after: 'Not present',
        fieldsSide: 'before',
        fields: [
          { field: 'Name', value: 'Synthetic station 2' },
          { field: 'Distance', value: '20 km' },
          { field: 'Planned stop', value: '5 min' },
          { field: 'Water', value: 'Yes' },
          { field: 'Drop bag', value: 'None' },
        ],
      },
    ]);
  });

  it('keeps every value of a repeat group, nested steps and targets included', () => {
    const rows = proposalRows(
      {
        entity: 'workout',
        id: id(80),
        before: { id: id(80), steps: [] },
        after: {
          id: id(80),
          steps: [
            {
              kind: 'repeat',
              times: 4,
              steps: [
                {
                  kind: 'work',
                  durationSeconds: 120,
                  target: { kind: 'heartRateBpm', min: 150, max: 165 },
                  notes: 'Controlled',
                },
                { kind: 'recovery', distanceMeters: 200 },
              ],
            },
          ],
        },
      } as never,
      'metric',
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.after).toBe('Repeat group, 4 times');
    const values = rows[0]!.fields!.map((item) => item.value);
    expect(values).toEqual(
      expect.arrayContaining([
        '4',
        'Work',
        '2 min',
        'Heart rate',
        '150 bpm',
        '165 bpm',
        'Controlled',
        'Recovery',
        '0.2 km',
      ]),
    );
  });

  it('shows an exercise removed from a workout as one row', () => {
    const rows = proposalRows(
      {
        entity: 'workout',
        id: id(80),
        before: {
          id: id(80),
          exercises: [{ id: id(81), name: 'Squat', sets: 3, repetitions: '8' }],
        },
        after: { id: id(80), exercises: [] },
      } as never,
      'metric',
    );
    expect(rows).toEqual([
      {
        field: 'Strength exercises · Exercise 1',
        before: 'Squat, 3 sets',
        after: 'Not present',
        fieldsSide: 'before',
        fields: [
          { field: 'Name', value: 'Squat' },
          { field: 'Sets', value: '3' },
          { field: 'Repetitions', value: '8' },
        ],
      },
    ]);
  });
});

describe('review rows of a changed profile', () => {
  const savedProfile = applyCommands(
    emptyWorkspace(),
    [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: {
          goals: 'Finish the Valley Trail 30.',
          heartRateZones: { cycling: [], running: [130, 150, 165] },
          restingHeartRateBpm: 50,
          maxHeartRateBpm: 190,
        },
      },
    ] as CommandInput[],
    { actor: 'owner' },
  ).state;
  const profileChange = (values: Record<string, unknown>) =>
    applyCommands(
      savedProfile,
      [{ action: 'profile.set', expectedRevision: 1, values }] as CommandInput[],
      { actor: 'agent' },
    ).changes[0]!;

  it('shows the goals, the zones of each sport and the heart rates with their unit', () => {
    expect(
      proposalRows(
        profileChange({
          goals: 'Run the Coastal Road 50.',
          heartRateZones: { cycling: [120, 140], running: [135, 155, 170] },
          restingHeartRateBpm: null,
          maxHeartRateBpm: 188,
        }),
      ),
    ).toEqual([
      { field: 'Goals', before: 'Finish the Valley Trail 30.', after: 'Run the Coastal Road 50.' },
      { field: 'Heart rate zones · Cycling', before: 'Not set', after: '120, 140 bpm' },
      {
        field: 'Heart rate zones · Running',
        before: '130, 150, 165 bpm',
        after: '135, 155, 170 bpm',
      },
      { field: 'Resting heart rate', before: '50 bpm', after: 'Not set' },
      { field: 'Maximum heart rate', before: '190 bpm', after: '188 bpm' },
    ]);
  });

  it('shows only the sport whose zones changed, and nothing for an untouched field', () => {
    expect(
      proposalRows(profileChange({ heartRateZones: { cycling: [], running: [130, 150, 170] } })),
    ).toEqual([
      {
        field: 'Heart rate zones · Running',
        before: '130, 150, 165 bpm',
        after: '130, 150, 170 bpm',
      },
    ]);
  });

  it('shows the zones of a sport that are cleared as Not set', () => {
    expect(proposalRows(profileChange({ heartRateZones: { cycling: [], running: [] } }))).toEqual([
      { field: 'Heart rate zones · Running', before: '130, 150, 165 bpm', after: 'Not set' },
    ]);
  });

  describe('with the source of a threshold', () => {
    const sourced = applyCommands(
      savedProfile,
      [
        {
          action: 'profile.set',
          expectedRevision: 1,
          values: {
            thresholdSources: {
              maxHeartRate: { source: 'tested', date: '2024-03-12' },
              heartRateZones: { source: 'device_estimate', date: null },
            },
          },
        },
      ] as CommandInput[],
      { actor: 'owner' },
    ).state;
    const sourceChange = (values: Record<string, unknown>) =>
      applyCommands(sourced, [{ action: 'profile.set', expectedRevision: 2, values }] as never, {
        actor: 'agent',
      }).changes[0]!;

    it('shows a source added to a value that had none', () => {
      expect(
        proposalRows(
          profileChange({
            thresholdSources: { restingHeartRate: { source: 'entered', date: '2024-05-02' } },
          }),
        ),
      ).toEqual([
        {
          field: 'Resting heart rate source',
          before: 'Not recorded',
          after: 'Entered on 2 May 2024',
        },
      ]);
    });

    it('shows the source and the day of each source that changed, and none that did not', () => {
      expect(
        proposalRows(
          sourceChange({
            thresholdSources: {
              maxHeartRate: { source: 'tested', date: '2024-06-01' },
              heartRateZones: { source: 'device_estimate', date: null },
            },
          }),
        ),
      ).toEqual([
        {
          field: 'Maximum heart rate source',
          before: 'Tested on 12 Mar 2024',
          after: 'Tested on 1 Jun 2024',
        },
      ]);
    });

    it('shows a source that goes with a changed value, and one that is removed', () => {
      expect(proposalRows(sourceChange({ maxHeartRateBpm: 181 }))).toEqual([
        { field: 'Maximum heart rate', before: '190 bpm', after: '181 bpm' },
        {
          field: 'Maximum heart rate source',
          before: 'Tested on 12 Mar 2024',
          after: 'Not recorded',
        },
      ]);
    });
  });
});

describe('review rows of a changed race', () => {
  const savedRace = (values: Record<string, unknown> = {}) =>
    applyCommands(
      emptyWorkspace(),
      [
        {
          action: 'event.create',
          values: {
            id: raceId,
            title: 'Synthetic race',
            kind: 'race',
            date: '2027-06-20',
            ...values,
          },
        },
      ] as CommandInput[],
      { actor: 'owner' },
    ).state;
  const rowsOfChange = (saved: ReturnType<typeof savedRace>, values: Record<string, unknown>) =>
    proposalRows(
      applyCommands(
        saved,
        [{ action: 'event.update', id: raceId, expectedRevision: 1, values }] as CommandInput[],
        { actor: 'agent' },
      ).changes[0]!,
    );

  it('shows each changed field with its value before and after', () => {
    expect(
      rowsOfChange(savedRace({ priority: 'B', notes: 'Hilly' }), {
        title: 'Renamed race',
        date: '2027-07-04',
        priority: 'A',
        notes: 'Flat',
        raceType: 'road',
      }).filter((row) => row.field !== 'Calendar date'),
    ).toEqual([
      { field: 'Title', before: 'Synthetic race', after: 'Renamed race' },
      { field: 'Date', before: '2027-06-20', after: '2027-07-04' },
      { field: 'Notes', before: 'Hilly', after: 'Flat' },
      { field: 'Priority', before: 'B · Important race', after: 'A · Main goal' },
      { field: 'Race type', before: 'Trail', after: 'Road' },
    ]);
  });

  it('shows a race stored without a type as a trail race, and a new race with nothing before', () => {
    expect(rowsOfChange(savedRace(), { raceType: 'road' })).toEqual([
      { field: 'Race type', before: 'Trail', after: 'Road' },
    ]);
    expect(
      proposalRows(
        applyCommands(
          emptyWorkspace(),
          [
            {
              action: 'event.create',
              values: { title: 'New', kind: 'race', date: '2027-06-20', raceType: 'road' },
            },
          ] as CommandInput[],
          { actor: 'agent' },
        ).changes[0]!,
      ).find((row) => row.field === 'Race type'),
    ).toEqual({ field: 'Race type', before: 'Not present', after: 'Road' });
  });

  it('shows a goal that becomes a race with no type before', () => {
    expect(
      rowsOfChange(savedRace({ kind: 'goal' }), { kind: 'race', raceType: 'road' }).filter(
        (row) => row.field === 'Race type',
      ),
    ).toEqual([{ field: 'Race type', before: 'Not present', after: 'Road' }]);
  });

  it('shows the priority and the type a race loses when it becomes a goal', () => {
    expect(rowsOfChange(savedRace({ priority: 'A', raceType: 'road' }), { kind: 'goal' })).toEqual([
      { field: 'Type', before: 'Race', after: 'Goal' },
      { field: 'Priority', before: 'A · Main goal', after: 'Not present' },
      { field: 'Race type', before: 'Road', after: 'Not present' },
    ]);
  });
});
