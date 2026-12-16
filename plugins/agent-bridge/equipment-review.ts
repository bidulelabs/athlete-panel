import { equipmentDefinitions, type EquipmentPreferences } from '@athlete-panel/contracts';
import { inventoryDescription, locationLabel } from '../training/public/shared';

type Line = { label: string; value: string };
function inventoryLines(settings: EquipmentPreferences | undefined, imperial: boolean) {
  const lines = new Map<string, Line>();
  if (!settings) return lines;
  const names = new Map(equipmentDefinitions(settings).map((d) => [d.id, d.name]));
  const put = (id: string, label: string, value: string) => lines.set(id, { label, value });
  const preference = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);
  if (settings.defaultLocationId)
    put(
      'default',
      'Default training location',
      locationLabel(settings, settings.defaultLocationId),
    );
  for (const item of settings.custom)
    put(
      'definition/' + item.id,
      'Custom equipment',
      item.name + (item.weighted ? ' · Weighted' : ''),
    );
  for (const [id, p] of Object.entries(settings.preferences))
    put('preference/' + id, names.get(id) + ' · General preference', preference(p));
  for (const location of settings.locations) {
    const { id, name, archived, mode } = location;
    put(
      id,
      'Training location',
      name +
        ' · ' +
        { partial: 'Partial list', complete: 'Complete list', bodyweight: 'Bodyweight only' }[
          mode
        ] +
        (archived ? ' · Archived' : ''),
    );
    for (const row of location.items) {
      const label = name + ' · ' + names.get(row.equipmentId);
      const key = id + '/' + row.equipmentId;
      put(key, label, inventoryDescription(row, imperial));
      if (row.preference)
        put('local/' + key, label + ' · Local preference', preference(row.preference));
    }
  }
  return lines;
}
export function equipmentRows(
  before: EquipmentPreferences | undefined,
  after: EquipmentPreferences | undefined,
  imperial: boolean,
) {
  const previous = inventoryLines(before, imperial),
    next = inventoryLines(after, imperial);
  return Array.from(new Set([...previous.keys(), ...next.keys()])).flatMap((key) => {
    const left = previous.get(key),
      right = next.get(key);
    if (left?.value === right?.value) return [];
    const fallback = key.startsWith('local/')
      ? 'Use general preference'
      : key.startsWith('preference/')
        ? 'Neutral'
        : key === 'default'
          ? 'No default'
          : undefined;
    return [
      {
        field: right?.label ?? left!.label,
        before: left?.value ?? fallback ?? 'Not present',
        after: right?.value ?? fallback ?? 'Removed',
      },
    ];
  });
}
