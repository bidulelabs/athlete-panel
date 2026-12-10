export function duration(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds)) return '—';
  const minutes = Math.round(seconds / 60);
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h${minutes % 60 ? ` ${minutes % 60}m` : ''}`
    : `${minutes}m`;
}
export function distance(meters: number | null | undefined, units = 'metric') {
  if (meters == null || !Number.isFinite(meters)) return '—';
  return `${(meters / (units === 'imperial' ? 1609.344 : 1000)).toFixed(1)} ${units === 'imperial' ? 'mi' : 'km'}`;
}
export function elevation(meters: number, units = 'metric') {
  return `${Math.round(meters * (units === 'imperial' ? 3.28084 : 1)).toLocaleString('en-GB')} ${units === 'imperial' ? 'ft' : 'm'}`;
}
