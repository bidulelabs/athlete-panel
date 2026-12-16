import type { EquipmentInventoryItem } from '@athlete-panel/contracts';
import { kilogramsPerPound } from './strength-loads';
import { unitFieldText } from './unit-field';

export const weightText = (kg: number, imperial: boolean) =>
  unitFieldText(kg, imperial ? kilogramsPerPound : 1) + (imperial ? ' lb' : ' kg');
export function inventoryDescription(entry: EquipmentInventoryItem, imperial: boolean) {
  const count = (n?: number) => (n ? n + ' × ' : '');
  const unit = (kg: number) => weightText(kg, imperial);
  if (entry.type === 'fixed')
    return entry.weights.map((w) => count(w.quantity) + unit(w.weightKg)).join(' · ');
  if (entry.type === 'adjustable')
    return (
      count(entry.quantity) +
      unit(entry.minKg) +
      ' – ' +
      unit(entry.maxKg) +
      (entry.stepKg ? ' · ' + unit(entry.stepKg) + ' steps' : '')
    );
  return entry.quantity ? entry.quantity + ' available' : 'Available';
}
