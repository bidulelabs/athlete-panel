import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  equipmentPreferencesSchema,
  emptyEquipmentPreferences,
  equipmentPreference,
  equipmentDefinitions,
  emptyWorkspace,
  type TrainingLocation,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { inventoryDescription } from '../../plugins/training/equipment';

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
