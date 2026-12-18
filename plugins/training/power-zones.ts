/** Six inclusive upper bounds, in percent of the rider's current FTP. */
export const defaultPowerZones = [55, 75, 90, 105, 120, 150] as const;
export function powerBounds(
  ftp: number | null | undefined,
  limits: readonly number[] = defaultPowerZones,
) {
  return ftp ? limits.map((value) => Math.floor((ftp * value) / 100)) : [];
}
export function zoneNumber(value: number | null, bounds: readonly number[]) {
  if (value === null || !bounds.length) return null;
  const index = bounds.findIndex((upper) => value <= upper);
  return index < 0 ? bounds.length + 1 : index + 1;
}
