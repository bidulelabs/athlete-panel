import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  totalEquipmentWeight,
  strengthExerciseSchema,
  equipmentPreferencesSchema,
  emptyEquipmentPreferences,
  equipmentPreference,
  equipmentDefinitions,
  emptyWorkspace,
  type TrainingLocation,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import {
  equipmentCompatibility,
  equipmentWarnings,
  inventoryDescription,
} from '../../plugins/training/equipment';

const id = randomUUID();
const home: TrainingLocation = {
  id,
  name: 'Home',
  mode: 'partial',
  items: [
    {
      equipmentId: 'dumbbells',
      type: 'adjustable',
      minKg: 2,
      maxKg: 24,
      stepKg: 2,
      quantity: 2,
      preference: 'neutral',
    },
  ],
};
const settings = {
  ...emptyEquipmentPreferences,
  locations: [home],
  defaultLocationId: id,
  preferences: { dumbbells: 'preferred' as const },
};
it('distinguishes a global preference, an override and an incomplete list', () => {
  expect(equipmentPreferencesSchema.parse(settings)).toEqual(settings);
  expect(equipmentPreference('dumbbells', settings)).toBe('preferred');
  expect(equipmentPreference('dumbbells', settings, home)).toBe('neutral');
  expect(equipmentPreference('rings', settings)).toBe('neutral');
  const custom = { id: randomUUID(), name: 'Sled', weighted: true };
  const value = equipmentPreferencesSchema.parse({
    ...settings,
    custom: [custom],
    preferences: { [custom.id]: 'avoid' },
  });
  expect(equipmentDefinitions(value).at(-1)).toMatchObject(custom);
  expect(
    inventoryDescription(
      { equipmentId: 'plates', type: 'fixed', weights: [{ weightKg: 4.5359237, quantity: 2 }] },
      true,
    ),
  ).toBe('2 × 10 lb');
});
it('rejects duplicate IDs, impossible weights and unknown references', () => {
  for (const patch of [
    { locations: [home, home] },
    { locations: [{ ...home, archived: true }] },
    { preferences: { missing: 'preferred' } },
    { locations: [{ ...home, items: [...home.items, ...home.items] }] },
    ...[
      { maxKg: 1 },
      { quantity: 0 },
      { stepKg: -2 },
      { equipmentId: 'rings' },
      { equipmentId: randomUUID() },
    ].map((change) => ({ locations: [{ ...home, items: [{ ...home.items[0], ...change }] }] })),
  ])
    expect(equipmentPreferencesSchema.safeParse({ ...settings, ...patch }).success).toBe(false);
});
it('requires a current profile and archives instead of dropping a location', () => {
  const change = {
    action: 'equipmentPreferences.update',
    expectedRevision: 1,
    values: settings,
  } as const;
  const options = { actor: 'owner' } as const;
  expect(() => applyCommands(emptyWorkspace(), [change], options)).toThrow('profile');
  const state = applyCommands(
    emptyWorkspace(),
    [{ action: 'profile.set', expectedRevision: null, values: { goals: 'Trail' } }, change],
    options,
  ).state;
  expect(state.profile?.goals).toBe('Trail');
  expect(() => applyCommands(state, [{ ...change, expectedRevision: 2 }], options)).toThrow(
    'Profile changed',
  );
  expect(() =>
    applyCommands(state, [{ ...change, values: emptyEquipmentPreferences }], options),
  ).toThrow('Archive');
  const next = applyCommands(
    state,
    [
      {
        ...change,
        values: { ...settings, defaultLocationId: null, locations: [{ ...home, archived: true }] },
      },
    ],
    options,
  );
  expect(next.state.profile?.equipmentPreferences?.locations[0]).toMatchObject({
    id,
    archived: true,
  });
});

it('checks only structured requirements and distinguishes unknown from unavailable', () => {
  const rings = { equipmentId: 'rings' };
  expect(equipmentCompatibility(rings).availability).toBe('unknown');
  expect(equipmentWarnings([rings], settings, id, false)).toEqual([]);
  const full = { ...settings, locations: [{ ...home, mode: 'complete' as const }] };
  expect(equipmentCompatibility(rings, full, id).reason).toBe('missing');
  expect(equipmentCompatibility({ equipmentId: 'pullUpBar' }, settings, 'bodyweight').reason).toBe(
    'missing',
  );
  expect(
    equipmentCompatibility({ equipmentId: 'bodyweight' }, settings, 'bodyweight').availability,
  ).toBe('available');
  expect(
    equipmentCompatibility(rings, { ...settings, preferences: { rings: 'avoid' } }, id),
  ).toMatchObject({ preference: 'avoid', availability: 'unknown' });
});
it('keeps per-item and total weights distinct and respects quantity, units and increments', () => {
  const row = { equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 12 };
  expect(totalEquipmentWeight([row, { equipmentId: 'bench' }])).toBe(24);
  expect(totalEquipmentWeight([{ equipmentId: 'rings' }])).toBeUndefined();
  const exercise = { name: 'Press', equipment: [row] };
  expect(() => strengthExerciseSchema.parse({ ...exercise, weightKg: 12 })).toThrow(
    'The total external load must match the equipment weights.',
  );
  expect(strengthExerciseSchema.parse({ ...exercise, weightKg: 24 }).weightKg).toBe(24);
  expect(equipmentCompatibility(row, settings, id)).toMatchObject({
    availability: 'available',
    preference: 'neutral',
  });
  expect(equipmentCompatibility({ ...row, quantity: 3 }, settings, id).reason).toBe('quantity');
  expect(equipmentCompatibility({ ...row, unitWeightKg: 13 }, settings, id).reason).toBe('weight');
  expect(equipmentWarnings([{ ...row, unitWeightKg: 13 }], settings, id, true)[0]).toContain('lb');
  expect(equipmentCompatibility({ ...row, unitWeightKg: 26 }, settings, id).reason).toBe('weight');
  const inventory = {
    ...settings,
    locations: [{ ...home, items: [{ equipmentId: 'dumbbells', type: 'available' as const }] }],
  };
  expect(equipmentCompatibility(row, inventory, id).availability).toBe('unknown');
});
it('keeps the total open until the weight of each loaded item is known', () => {
  const bar = { equipmentId: 'barbell', unitWeightKg: 20 };
  const plates = { equipmentId: 'plates', quantity: 2 };
  expect(totalEquipmentWeight([bar, plates])).toBeUndefined();
  expect(
    totalEquipmentWeight([bar, { equipmentId: randomUUID(), customName: 'Chains' }]),
  ).toBeUndefined();
  expect(totalEquipmentWeight([bar, { ...plates, unitWeightKg: 5 }])).toBe(30);
  const manual = { name: 'Press', equipment: [bar, plates], weightKg: 30 };
  expect(strengthExerciseSchema.parse(manual)).toEqual(manual);
});
it('warns about too few adjustable dumbbells even when the weight step is unknown', () => {
  const item = {
    equipmentId: 'dumbbells',
    type: 'adjustable' as const,
    minKg: 5,
    maxKg: 25,
    quantity: 1,
  };
  const prefs = { ...settings, locations: [{ ...home, items: [item] }] };
  const pair = { equipmentId: 'dumbbells', quantity: 2, unitWeightKg: 12 };
  expect(equipmentCompatibility(pair, prefs, id)).toMatchObject({
    availability: 'unavailable',
    reason: 'quantity',
  });
  expect(equipmentWarnings([pair], prefs, id, false)[0]).toContain('Insufficient quantity');
  expect(equipmentCompatibility({ ...pair, quantity: 1 }, prefs, id).availability).toBe('unknown');
  expect(
    equipmentCompatibility({ ...pair, quantity: 1, unitWeightKg: 5 }, prefs, id).availability,
  ).toBe('available');
});
it('checks quantities at the requested fixed weight and shows options without substituting', () => {
  const item = {
    equipmentId: 'kettlebells',
    type: 'fixed' as const,
    weights: [
      { weightKg: 16, quantity: 1 },
      { weightKg: 24, quantity: 2 },
    ],
  };
  const prefs = { ...settings, locations: [{ ...home, items: [item] }] };
  const row = { equipmentId: 'kettlebells', unitWeightKg: 20 };
  expect(equipmentWarnings([row], prefs, id, false)[0]).toMatch(/16 kg.*24 kg/);
  expect(row.unitWeightKg).toBe(20);
  expect(equipmentCompatibility({ ...row, unitWeightKg: 16, quantity: 2 }, prefs, id).reason).toBe(
    'quantity',
  );
});
