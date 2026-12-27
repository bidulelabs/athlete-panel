import type { PerformedSet, StrengthSession } from '@athlete-panel/contracts';
import { equipmentName, weightText } from './equipment';

export function loadLabel(set: PerformedSet, imperial: boolean) {
  switch (set.loadKind) {
    case 'bodyweight':
      return 'Bodyweight';
    case 'assisted':
      return set.assistanceKg == null
        ? 'Assisted'
        : weightText(set.assistanceKg, imperial) + ' assistance';
    default:
      return set.totalKg == null ? 'Load unknown' : weightText(set.totalKg, imperial) + ' total';
  }
}
export function equipmentLabel(set: PerformedSet, imperial: boolean) {
  return [
    ...set.equipment
      .filter((item) => item.equipmentId !== 'bodyweight')
      .map((item) => {
        const quantity = item.quantity ?? 1;
        const label = equipmentName(item);
        if (item.unitWeightKg == null) return quantity === 1 ? label : quantity + ' × ' + label;
        return (
          quantity +
          ' × ' +
          weightText(item.unitWeightKg, imperial) +
          ' ' +
          (item.customName ?? label.toLowerCase())
        );
      }),
    set.description,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function setCounts({ measure, sets }: Pick<StrengthSession, 'measure' | 'sets'>) {
  return sets.map((s) => (measure === 'hold' ? s.durationSeconds : s.reps) ?? '?').join(', ');
}
export function setUnit({ measure, perSide }: Pick<StrengthSession, 'measure' | 'perSide'>) {
  return (measure === 'hold' ? 's' : 'reps') + (perSide ? ' per side' : '');
}
export function sessionLabel(
  session: Pick<StrengthSession, 'sets' | 'measure' | 'perSide'>,
  imperial: boolean,
  compact = false,
) {
  const loads = session.sets.map((s) => {
    const item = s.equipment[0];
    const label =
      compact && s.equipment.length === 1 && item?.unitWeightKg
        ? (item.quantity ?? 1) + ' × ' + weightText(item.unitWeightKg, imperial)
        : equipmentLabel(s, imperial);
    return [label, loadLabel(s, imperial)].filter(Boolean).join(' · ');
  });
  if (new Set(loads).size === 1)
    return setCounts(session) + ' ' + setUnit(session) + ' · ' + loads[0];
  if (compact) return setCounts(session) + ' ' + setUnit(session) + ' · Mixed loads';
  return session.sets
    .map(
      (s, i) =>
        setCounts({ measure: session.measure, sets: [s] }) +
        ' ' +
        setUnit(session) +
        ' · ' +
        loads[i],
    )
    .join(' / ');
}
