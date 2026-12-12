export function finishTime(seconds: number | null | undefined) {
  if (seconds === null || seconds === undefined) return 'Not available';
  const minutes = Math.round(seconds / 60);
  return `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m`;
}
export const signedPercent = (percent: number) => `${percent > 0 ? '+' : ''}${percent} %`;
