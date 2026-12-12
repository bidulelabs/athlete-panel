import type { RacePlan } from '@athlete-panel/contracts';

export type GearItem = RacePlan['gear'][number];

export function gearFromForm(form: FormData, savedGear: readonly GearItem[]): GearItem[] {
  const mandatoryIds = new Set(form.getAll('gearMandatory').map(String));
  const names = form.getAll('gearName');
  const places = form.getAll('gearWhere');
  return form.getAll('gearId').map((id, index) => ({
    id: String(id),
    name: String(names[index]).trim(),
    where: String(places[index]).trim(),
    mandatory: mandatoryIds.has(String(id)),
    packed: savedGear.find((saved) => saved.id === id)?.packed ?? false,
  }));
}

export const gearAfterTick = (gear: readonly GearItem[], itemId: string): GearItem[] =>
  gear.map((item) => (item.id === itemId ? { ...item, packed: !item.packed } : item));

export function gearPackedLabel(gear: readonly GearItem[]) {
  const mandatoryNotPacked = gear.filter((item) => item.mandatory && !item.packed).length;
  return [
    `${gear.filter((item) => item.packed).length} of ${gear.length} packed`,
    ...(mandatoryNotPacked > 0 ? [`${mandatoryNotPacked} mandatory not packed`] : []),
  ].join(' · ');
}
