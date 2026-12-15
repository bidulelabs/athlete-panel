import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { emptyRaceNutrition, type CommandInput } from '@athlete-panel/contracts';
import { isolatedDatabaseUrl } from '../support/test-database';
import { closeDatabase, connection } from '../../packages/host/src/db';
import { migrate } from '../../packages/host/src/migrations';
import { loadWorkspace } from '../../instance/services';
import { mutate } from '../../plugins/training/service';
import {
  applyProposal,
  contextForToken,
  createGrant,
  preflightProposal,
  proposalDetails,
  reviewProposal,
  submitProposal,
  undoChange,
} from '../../plugins/agent-bridge/service';

const url = isolatedDatabaseUrl();
const range = { from: '2026-11-01', to: '2027-06-30' };
const raceId = randomUUID();
const gelId = randomUUID();
const drinkId = randomUUID();
beforeAll(async () => {
  await closeDatabase();
  process.env.DATABASE_URL = url;
  process.env.ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  await migrate();
});
beforeEach(async () => {
  await connection()`truncate agent_bridge.coaching_decisions,host.proposals,agent_bridge.planning_reads,host.grants,host.changes,host.idempotency,athlete.records,training.records`;
  await owner([
    { action: 'profile.set', expectedRevision: null, values: { displayName: 'Synthetic owner' } },
    {
      action: 'event.create',
      values: { id: raceId, title: 'Synthetic mountain race', kind: 'race', date: '2027-06-20' },
    },
  ]);
});
afterAll(closeDatabase);

const owner = (commands: CommandInput[]) => mutate({ commands, idempotencyKey: randomUUID() });
const product = (id: string, name: string, values: object = {}) => ({
  id,
  name,
  kind: 'gel',
  carbohydrateGrams: 30,
  fluidMillilitres: null,
  sodiumMilligrams: null,
  caffeineMilligrams: null,
  source: 'label',
  tolerance: 'comfortable',
  ...values,
});
const gel = product(gelId, 'Synthetic citrus gel');
const drink = product(drinkId, 'Synthetic drink mix', { kind: 'drink', fluidMillilitres: 500 });
const perHour = { carbohydrateGrams: 60, fluidMillilitres: 500, sodiumMilligrams: null };
const saveNutrition = async (products = [gel], carryCapacityMillilitres: number | null = 1000) => {
  const { profile } = await loadWorkspace();
  await owner([
    {
      action: 'profile.set',
      expectedRevision: profile!.revision,
      values: { nutrition: { products, carryCapacityMillilitres, preferences: 'Vegan.' } },
    } as CommandInput,
  ]);
};
const grant = (planning: Record<string, unknown> = {}) =>
  createGrant({
    label: 'Synthetic race preparation',
    version: 2,
    history: null,
    planning: {
      ...range,
      includeNotes: false,
      raceIds: [raceId],
      includeRehearsals: true,
      ...planning,
    },
  });
const grantWithPermission = () => grant({ allowNutritionChanges: true });
const nutritionUpdate = (values: object, expectedRevision?: number) => ({
  action: 'nutrition.update',
  expectedRevision: expectedRevision ?? 2,
  values,
});
async function submit(token: string, commands: unknown[], contextDigest?: string) {
  const result = await submitProposal(token, {
    commands,
    summary: 'Update the nutrition settings',
    contextDigest: contextDigest ?? (await contextForToken(token)).contextDigest,
    idempotencyKey: randomUUID(),
  });
  return { id: result.id, digest: result.digest };
}
const apply = (proposal: { id: string; digest: string }) =>
  applyProposal({ ...proposal, idempotencyKey: randomUUID() });
const proposalCount = async () => (await connection()`select id from host.proposals`).length;
const savedNutrition = async () => (await loadWorkspace()).profile!.nutrition;
const racePlanNaming = (productId: string) => ({
  action: 'racePlan.create',
  values: {
    eventId: raceId,
    courseId: null,
    briefing: '',
    pacing: [],
    assumptions: [],
    openQuestions: [],
    nutrition: {
      ...emptyRaceNutrition,
      schedule: [{ productId, servings: 1, everyMinutes: 30 }],
    },
  },
});

it('gives the agent the profile revision along with the products', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const { context } = await contextForToken(token);
  expect(context.profile).toMatchObject({ revision: 2, nutrition: { products: [gel] } });
});

it('writes nothing before the owner applies, then adds the product, the amounts and the capacity', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const bar = product(randomUUID(), 'Synthetic rice bar', { kind: 'food' });
  const proposal = await submit(token, [
    nutritionUpdate({
      products: [bar, { ...gel, carbohydrateGrams: 25 }],
      carryCapacityMillilitres: 1500,
      usualPerHour: perHour,
      goalPerHour: { ...perHour, carbohydrateGrams: 80 },
    }),
  ]);
  expect(await savedNutrition()).toEqual({
    products: [gel],
    carryCapacityMillilitres: 1000,
    preferences: 'Vegan.',
  });
  expect((await reviewProposal(proposal)).applicability).toBe('ready');
  const details = await proposalDetails(proposal);
  expect(details.changes.map((change) => change.entity)).toEqual(['profile']);
  expect(await savedNutrition()).toMatchObject({ carryCapacityMillilitres: 1000 });
  const applied = await apply(proposal);
  expect(applied.changes.map((change) => change.entity)).toEqual(['profile']);
  expect(await savedNutrition()).toEqual({
    products: [{ ...gel, carbohydrateGrams: 25 }, bar],
    carryCapacityMillilitres: 1500,
    preferences: 'Vegan.',
    usualPerHour: perHour,
    goalPerHour: { ...perHour, carbohydrateGrams: 80 },
  });
  expect((await loadWorkspace()).profile!.displayName).toBe('Synthetic owner');
});

it('undoes an applied nutrition change', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const applied = await apply(
    await submit(token, [nutritionUpdate({ products: [product(randomUUID(), 'Synthetic bar')] })]),
  );
  expect((await savedNutrition())!.products).toHaveLength(2);
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  expect(await savedNutrition()).toEqual({
    products: [gel],
    carryCapacityMillilitres: 1000,
    preferences: 'Vegan.',
  });
});

it('fills a profile that has no nutrition yet', async () => {
  const { token } = await grantWithPermission();
  await apply(await submit(token, [nutritionUpdate({ products: [gel] }, 1)]));
  expect(await savedNutrition()).toEqual({
    products: [gel],
    carryCapacityMillilitres: null,
    preferences: '',
  });
});

it.each([
  ['no permission', {}],
  ['the permission false', { allowNutritionChanges: false }],
])('refuses a nutrition change on a grant with %s', async (_label, planning) => {
  await saveNutrition();
  const { token } = await grant(planning);
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]),
  ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  expect(await proposalCount()).toBe(0);
});

const grantKindsWithoutPermission = [
  ['a race connection with no permission', () => grant()],
  ['a race connection with the permission false', () => grant({ allowNutritionChanges: false })],
  [
    'a connection without a race',
    () =>
      createGrant({
        label: 'Synthetic planning',
        version: 2,
        history: null,
        planning: { ...range, includeNotes: false },
      }),
  ],
] as const;
const checkAndPropose = [
  ['the check', preflightProposal],
  ['the proposal', submitProposal],
] as const;
const answersThatTellAboutTheSavedNutrition = [
  [
    'a product named like a saved one',
    { products: [product(randomUUID(), 'SYNTHETIC  citrus gel')] },
    2,
  ],
  ['values equal to the saved ones', { carryCapacityMillilitres: 1000, preferences: 'Vegan.' }, 2],
  ['a revision that is not the saved one', { carryCapacityMillilitres: 1500 }, 99],
] as const;

describe.each(grantKindsWithoutPermission)('%s', (_kind, makeGrant) =>
  describe.each(checkAndPropose)('on %s', (_entry, send) =>
    it.each(answersThatTellAboutTheSavedNutrition)(
      'answers forbidden for %s, whatever the saved nutrition holds',
      async (_case, values, expectedRevision) => {
        await saveNutrition();
        const { token } = await makeGrant();
        await expect(
          send(token, {
            commands: [nutritionUpdate(values, expectedRevision)],
            summary: 'Update the nutrition settings',
            contextDigest: (await contextForToken(token)).contextDigest,
            idempotencyKey: randomUUID(),
          }),
        ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
        expect(await proposalCount()).toBe(0);
        expect((await savedNutrition())!.carryCapacityMillilitres).toBe(1000);
      },
    ),
  ),
);

it('refuses a nutrition change on a grant approved without a race', async () => {
  await saveNutrition();
  const { token } = await createGrant({
    label: 'Synthetic planning',
    version: 2,
    history: null,
    planning: { ...range, includeNotes: false },
  });
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]),
  ).rejects.toMatchObject({ code: 'forbidden', status: 403 });
  expect(await proposalCount()).toBe(0);
});

it('does not accept the permission on a grant without a race', async () => {
  await expect(
    createGrant({
      label: 'Synthetic planning',
      version: 2,
      history: null,
      planning: { ...range, includeNotes: false, allowNutritionChanges: true },
    }),
  ).rejects.toThrow();
  expect(await connection()`select id from host.grants`).toHaveLength(0);
});

it('refuses a revision that is not the one of the profile', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 }, 1)]),
  ).rejects.toMatchObject({ code: 'STALE_REVISION', status: 409 });
  expect(await proposalCount()).toBe(0);
});

it('asks for a new read when the owner changes the profile after the agent read it', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const read = await contextForToken(token);
  await owner([
    { action: 'profile.set', expectedRevision: 2, values: { goals: 'Finish.' } },
  ] as CommandInput[]);
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 })], read.contextDigest),
  ).rejects.toMatchObject({ code: 'stale_context' });
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]),
  ).rejects.toMatchObject({ code: 'STALE_REVISION' });
  await expect(
    submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 }, 3)]),
  ).resolves.toBeDefined();
});

it('refuses to apply once the owner changed the nutrition after the proposal, and writes nothing', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const proposal = await submit(token, [nutritionUpdate({ carryCapacityMillilitres: 1500 })]);
  await saveNutrition([gel, drink], 2000);
  const review = await reviewProposal(proposal);
  expect(review.conflicts[0]).toMatchObject({ code: 'STALE_REVISION' });
  await expect(apply(proposal)).rejects.toMatchObject({ code: 'STALE_REVISION' });
  expect(await savedNutrition()).toMatchObject({
    products: [gel, drink],
    carryCapacityMillilitres: 2000,
  });
});

it.each([
  ['a negative amount', { products: [product(randomUUID(), 'Bar', { carbohydrateGrams: -1 })] }],
  [
    'an amount that is not a number',
    { products: [product(randomUUID(), 'Bar', { sodiumMilligrams: NaN })] },
  ],
  [
    'an absurdly large amount',
    { products: [product(randomUUID(), 'Bar', { caffeineMilligrams: 1e9 })] },
  ],
  ['a blank name', { products: [product(randomUUID(), '   ')] }],
  ['a negative hourly amount', { usualPerHour: { ...perHour, carbohydrateGrams: -5 } }],
  ['an absurd hourly amount', { goalPerHour: { ...perHour, fluidMillilitres: 1e9 } }],
  ['a negative carry capacity', { carryCapacityMillilitres: -1 }],
  ['a field outside the nutrition profile', { displayName: 'Renamed' }],
  ['an empty patch', {}],
])('refuses %s and stores nothing', async (_label, values) => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  await expect(submit(token, [nutritionUpdate(values)])).rejects.toThrow();
  expect(await proposalCount()).toBe(0);
  expect((await savedNutrition())!.products).toEqual([gel]);
});

it.each([
  ['a saved product', { products: [product(randomUUID(), ' synthetic  CITRUS gel ')] }],
  [
    'another new product of the same proposal',
    { products: [product(randomUUID(), 'Bar'), product(randomUUID(), 'bar')] },
  ],
  ['a product renamed to a saved name', { products: [{ ...drink, name: gel.name }] }],
])('refuses a name already used by %s', async (_label, values) => {
  await saveNutrition([gel, drink]);
  const { token } = await grantWithPermission();
  await expect(submit(token, [nutritionUpdate(values)])).rejects.toMatchObject({
    code: 'DUPLICATE_PRODUCT_NAME',
    status: 400,
  });
  expect(await proposalCount()).toBe(0);
});

it('refuses more than 50 products', async () => {
  await saveNutrition(
    Array.from({ length: 50 }, (_, index) => product(randomUUID(), `Synthetic product ${index}`)),
  );
  const { token } = await grantWithPermission();
  await expect(
    submit(token, [nutritionUpdate({ products: [product(randomUUID(), 'One too many')] })]),
  ).rejects.toThrow();
  expect(await proposalCount()).toBe(0);
});

it('lets a race plan of the same proposal name a product that proposal adds, and applies both', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const bar = product(randomUUID(), 'Synthetic rice bar', { kind: 'food' });
  const proposal = await submit(token, [
    racePlanNaming(bar.id),
    nutritionUpdate({ products: [bar] }),
  ]);
  expect((await reviewProposal(proposal)).applicability).toBe('ready');
  await apply(proposal);
  const saved = await loadWorkspace();
  expect(saved.profile!.nutrition!.products.map((item) => item.id)).toEqual([gelId, bar.id]);
  expect(saved.racePlans[0]!.nutrition.schedule).toEqual([
    { productId: bar.id, servings: 1, everyMinutes: 30 },
  ]);
});

it('still refuses a race plan naming a product nothing adds, with or without a nutrition change', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  await expect(submit(token, [racePlanNaming(randomUUID())])).rejects.toMatchObject({
    code: 'unknown_product',
  });
  await expect(
    submit(token, [
      nutritionUpdate({ products: [product(randomUUID(), 'Synthetic rice bar')] }),
      racePlanNaming(randomUUID()),
    ]),
  ).rejects.toMatchObject({ code: 'unknown_product' });
  expect(await proposalCount()).toBe(0);
});

it('refuses a race plan naming a new product when the grant cannot change nutrition, and stores nothing', async () => {
  await saveNutrition();
  const { token } = await grant();
  const bar = product(randomUUID(), 'Synthetic rice bar');
  await expect(
    submit(token, [racePlanNaming(bar.id), nutritionUpdate({ products: [bar] })]),
  ).rejects.toMatchObject({ code: 'forbidden' });
  expect(await proposalCount()).toBe(0);
  expect((await loadWorkspace()).racePlans).toHaveLength(0);
});

it('applies a race plan and a nutrition change together and undoes them together', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const bar = product(randomUUID(), 'Synthetic rice bar');
  const applied = await apply(
    await submit(token, [racePlanNaming(bar.id), nutritionUpdate({ products: [bar] })]),
  );
  await undoChange({ id: applied.id, idempotencyKey: randomUUID() });
  const undone = await loadWorkspace();
  expect(undone.racePlans).toHaveLength(0);
  expect(undone.profile!.nutrition!.products).toEqual([gel]);
});

it('reads the same nutrition again, with a new digest, after the proposal is applied', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  const before = await contextForToken(token);
  await apply(await submit(token, [nutritionUpdate({ usualPerHour: perHour })]));
  const after = await contextForToken(token);
  expect(after.contextDigest).not.toBe(before.contextDigest);
  expect(after.context.profile!.nutrition).toMatchObject({ usualPerHour: perHour });
});

const unknownAmounts = { carbohydrateGrams: null, fluidMillilitres: null, sodiumMilligrams: null };

it('clears an hourly set the owner saved when the agent sends it with every amount unknown', async () => {
  const { profile } = await loadWorkspace();
  await owner([
    {
      action: 'profile.set',
      expectedRevision: profile!.revision,
      values: {
        nutrition: {
          products: [gel],
          carryCapacityMillilitres: 1000,
          preferences: 'Vegan.',
          usualPerHour: perHour,
          goalPerHour: perHour,
        },
      },
    } as CommandInput,
  ]);
  const { token } = await grantWithPermission();
  await apply(await submit(token, [nutritionUpdate({ usualPerHour: unknownAmounts })]));
  const nutrition = await savedNutrition();
  expect(nutrition).not.toHaveProperty('usualPerHour');
  expect(nutrition!.goalPerHour).toEqual(perHour);
});

it('stores no change when the command sets nothing but the defaults on a profile with no nutrition', async () => {
  const { token } = await grantWithPermission();
  const stored = await submit(token, [
    nutritionUpdate(
      { preferences: '', carryCapacityMillilitres: null, goalPerHour: unknownAmounts },
      1,
    ),
  ]);
  const [row] = await connection()`select changes from host.proposals where id = ${stored.id}`;
  expect(row!.changes).toEqual([]);
  await apply(stored);
  expect(await savedNutrition()).toBeUndefined();
});

it('refuses an empty list of products', async () => {
  await saveNutrition();
  const { token } = await grantWithPermission();
  await expect(submit(token, [nutritionUpdate({ products: [] })])).rejects.toThrow(
    /expected array to have >=1 items/,
  );
  expect(await proposalCount()).toBe(0);
});
