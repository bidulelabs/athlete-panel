export type HeartRateRange = { restingHeartRateBpm: number; maxHeartRateBpm: number };
const banisterWeight = 0.64;
const banisterExponent = 1.92;

export function sessionLoad(
  {
    averageHeartRateBpm,
    durationSeconds,
  }: { date?: string; averageHeartRateBpm: number | null; durationSeconds: number | null },
  { restingHeartRateBpm, maxHeartRateBpm }: HeartRateRange,
) {
  if (averageHeartRateBpm === null || durationSeconds === null) return null;
  const heartRateReserve = Math.min(
    1,
    Math.max(
      0,
      (averageHeartRateBpm - restingHeartRateBpm) / (maxHeartRateBpm - restingHeartRateBpm),
    ),
  );
  return (
    (durationSeconds / 60) *
    heartRateReserve *
    banisterWeight *
    Math.exp(banisterExponent * heartRateReserve)
  );
}
