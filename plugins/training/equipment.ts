import {
  equipmentDefinitions,
  equipmentPreference,
  type EquipmentCompatibility,
  type ExerciseEquipment,
  type EquipmentPreferences,
  type EquipmentInventoryItem,
} from '@athlete-panel/contracts';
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

export function trainingLocation(settings?: EquipmentPreferences, id?: string | null) {
  return settings?.locations.find((l) => l.id === id);
}
export function locationLabel(settings?: EquipmentPreferences, id?: string | null) {
  if (id === 'bodyweight') return 'Bodyweight only';
  const l = trainingLocation(settings, id);
  return l ? l.name + (l.archived ? ' (archived)' : '') : id ? 'Previous location' : 'Unspecified';
}
export function equipmentName(row: ExerciseEquipment) {
  return (
    row.customName ??
    equipmentDefinitions().find((d) => d.id === row.equipmentId)?.name ??
    'Custom equipment'
  );
}
export function prescriptionEquipment(row: ExerciseEquipment, imperial: boolean) {
  return [
    equipmentName(row),
    row.unitWeightKg != null
      ? (row.quantity ?? 1) + ' × ' + weightText(row.unitWeightKg, imperial)
      : row.quantity
        ? '× ' + row.quantity
        : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function equipmentCompatibility(
  row: ExerciseEquipment,
  settings?: EquipmentPreferences,
  locationId?: string | null,
): EquipmentCompatibility {
  const location = trainingLocation(settings, locationId);
  const { equipmentId, unitWeightKg: weight, quantity } = row;
  const preference = equipmentPreference(equipmentId, settings, location);
  const result = (
    availability: EquipmentCompatibility['availability'],
    reason?: EquipmentCompatibility['reason'],
  ) => ({ equipmentId, preference, availability, reason });
  if (equipmentId === 'bodyweight') return result('available');
  if (locationId === 'bodyweight' || location?.mode === 'bodyweight')
    return result('unavailable', 'missing');
  const item = location?.items.find((i) => i.equipmentId === equipmentId);
  if (!item)
    return location?.mode === 'complete' ? result('unavailable', 'missing') : result('unknown');
  let count: number | undefined;
  let unknownWeight = weight != null && item.type === 'available';
  const epsilon = 0.00001;
  if (item.type === 'fixed') {
    if (weight != null) {
      const exact = item.weights.find((w) => Math.abs(w.weightKg - weight) < epsilon);
      if (!exact) return result('unavailable', 'weight');
      count = exact.quantity;
    } else if (item.weights.every((w) => w.quantity != null))
      count = item.weights.reduce((sum, w) => sum + w.quantity!, 0);
  } else {
    count = item.quantity;
    if (item.type === 'adjustable' && weight != null) {
      const offset = weight - item.minKg;
      const step = item.stepKg;
      if (
        offset < -epsilon ||
        weight > item.maxKg + epsilon ||
        (step && Math.abs(offset - Math.round(offset / step) * step) > epsilon)
      )
        return result('unavailable', 'weight');
      unknownWeight = !step && offset > epsilon && weight < item.maxKg - epsilon;
    }
  }
  if (count != null && (quantity ?? 1) > count) return result('unavailable', 'quantity');
  if (unknownWeight || ((quantity ?? 1) > 1 && count == null)) return result('unknown');
  return result('available');
}
export function equipmentWarnings(
  rows: ExerciseEquipment[] | undefined,
  settings: EquipmentPreferences | undefined,
  locationId: string | null | undefined,
  imperial: boolean,
) {
  const location = trainingLocation(settings, locationId);
  return (rows ?? []).flatMap((row) => {
    const { availability, reason, preference } = equipmentCompatibility(row, settings, locationId);
    const warnings: string[] = [];
    const name = equipmentName(row);
    if (availability === 'unavailable') {
      const item = location?.items.find((i) => i.equipmentId === row.equipmentId);
      const note = reason === 'quantity' ? 'Insufficient quantity' : 'Unavailable';
      const detail =
        reason !== 'missing' && item
          ? ' Available here · ' + inventoryDescription(item, imperial)
          : '';
      warnings.push(
        prescriptionEquipment(row, imperial) +
          ' — ' +
          note +
          ' (' +
          locationLabel(settings, locationId) +
          ').' +
          detail,
      );
    }
    if (preference === 'avoid') warnings.push(name + ' — You prefer to avoid this equipment.');
    return warnings;
  });
}
