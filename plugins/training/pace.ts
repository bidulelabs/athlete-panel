export type Units = 'metric' | 'imperial';

export const pacePattern = '(?!0+:00$)\\d{1,3}:[0-5]\\d';
const paceText = new RegExp(`^(?:${pacePattern})$`);
const kilometersPerUnit = (units: Units) => (units === 'imperial' ? 1.609344 : 1);

export function formatPace(
  secondsPerKilometer: number,
  units: Units,
  tenthsOfSecond = false,
): string {
  if (!Number.isFinite(secondsPerKilometer)) return '';
  const scaled = secondsPerKilometer * kilometersPerUnit(units);
  if (tenthsOfSecond) {
    const seconds = Math.round(scaled * 10) / 10;
    return `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(1).padStart(4, '0')}`;
  }
  const seconds = Math.round(scaled);
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function paceKeepingOrder(
  bound: 'min' | 'max',
  typed: number,
  otherBound: number,
  units: Units,
): number {
  const outOfOrder = bound === 'min' ? typed > otherBound : typed < otherBound;
  return outOfOrder && formatPace(typed, units) === formatPace(otherBound, units)
    ? otherBound
    : typed;
}

export function secondsPerKilometerFromPace(text: string, units: Units): number | null {
  if (!paceText.test(text)) return null;
  const [minutes, seconds] = text.split(':').map(Number);
  return (minutes! * 60 + seconds!) / kilometersPerUnit(units);
}
