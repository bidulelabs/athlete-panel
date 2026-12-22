import type { Activity } from '@athlete-panel/contracts';

type Recording = Pick<Activity, 'provider' | 'sport' | 'startedAt' | 'durationSeconds'>;

// Compare integer milliseconds so the inclusive thresholds also hold at midnight.
function timing(trainer: Recording, watch: Recording) {
  if (
    trainer.provider !== 'trainer' ||
    watch.provider === 'trainer' ||
    trainer.sport !== 'cycling' ||
    watch.sport !== 'cycling' ||
    !trainer.durationSeconds ||
    !watch.durationSeconds
  )
    return;
  const start = Date.parse(trainer.startedAt);
  const other = Date.parse(watch.startedAt);
  const a = trainer.durationSeconds * 1000;
  const b = watch.durationSeconds * 1000;
  return {
    gap: Math.abs(start - other),
    a,
    b,
    shorter: Math.min(a, b),
    overlap: Math.min(start + a, other + b) - Math.max(start, other),
  };
}

export function possibleRideMatch(trainer: Recording, watch: Recording) {
  const t = timing(trainer, watch);
  return !!t && t.gap <= 600_000 && t.overlap * 2 >= t.shorter;
}

export function confidentRideMatch(trainer: Recording, watch: Recording) {
  const t = timing(trainer, watch);
  return (
    watch.provider === 'garmin' &&
    !!t &&
    t.gap <= 300_000 &&
    Math.abs(t.a - t.b) * 10 <= t.a &&
    t.overlap * 10 >= t.shorter * 9
  );
}

// Count all plausible alternatives in both directions before choosing anything.
// A weaker suggestion still makes the choice ambiguous for the owner.
export function uniqueRideMatches<T extends Recording & { id: string }>(rides: T[]) {
  const watches = rides.filter((r) => r.provider === 'garmin');
  const trainers = rides.filter((r) => r.provider === 'trainer');
  return trainers.flatMap((trainer) => {
    const options = watches.filter((w) => possibleRideMatch(trainer, w));
    const watch = options[0];
    if (
      options.length !== 1 ||
      !watch ||
      !confidentRideMatch(trainer, watch) ||
      trainers.some((other) => other.id !== trainer.id && possibleRideMatch(other, watch))
    )
      return [];
    return [{ trainer, watch }];
  });
}
