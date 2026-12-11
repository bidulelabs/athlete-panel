export type Units = 'metric' | 'imperial';

export const pacePattern = '(?!0+:00$)\\d{1,3}:[0-5]\\d';
const paceText = new RegExp(`^(?:${pacePattern})$`);
const kilometersPerUnit = (units: Units) => (units === 'imperial' ? 1.609344 : 1);

export function formatPace(secondsPerKilometer: number, units: Units): string {
  if (!Number.isFinite(secondsPerKilometer)) return '';
  const seconds = Math.round(secondsPerKilometer * kilometersPerUnit(units));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

export function secondsPerKilometerFromPace(text: string, units: Units): number | null {
  if (!paceText.test(text)) return null;
  const [minutes, seconds] = text.split(':').map(Number);
  return (minutes! * 60 + seconds!) / kilometersPerUnit(units);
}
