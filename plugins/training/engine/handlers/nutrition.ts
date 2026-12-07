import { nutritionProfileSchema, type Command } from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { fail } from '../errors';

const nameToCompare = (name: string) => name.normalize('NFC').replace(/\s+/gu, ' ').toLowerCase();

export function handleNutrition(
  context: CommandContext,
  command: Extract<Command, { action: 'nutrition.update' }>,
): void {
  const { profile } = context.state;
  if (!profile) fail('NOT_FOUND', 'Save the athlete profile before changing nutrition settings.');
  if (command.expectedRevision !== profile.revision)
    fail('STALE_REVISION', 'Profile changed. Reload before saving.');
  const savedNutrition = profile.nutrition ?? {
    products: [],
    carryCapacityMillilitres: null,
    preferences: '',
  };
  const { products: sentProducts = [], ...fields } = command.values;
  const sentProductsById = new Map(sentProducts.map((product) => [product.id, product]));
  const savedProductIds = new Set(savedNutrition.products.map((product) => product.id));
  const products = [
    ...savedNutrition.products.map((product) => sentProductsById.get(product.id) ?? product),
    ...sentProducts.filter((product) => !savedProductIds.has(product.id)),
  ];
  for (const product of sentProducts)
    if (
      products.some(
        (other) =>
          other.id !== product.id && nameToCompare(other.name) === nameToCompare(product.name),
      )
    )
      fail('DUPLICATE_PRODUCT_NAME', `Another product is already named "${product.name}".`);
  profile.nutrition = nutritionProfileSchema.parse({ ...savedNutrition, ...fields, products });
}
