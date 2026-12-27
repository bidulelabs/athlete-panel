import type { FuelingSession, FuelingQuery, Rehearsal, RaceReview } from '@athlete-panel/contracts';

type Line = FuelingSession['items'][number];
type Totals = NonNullable<FuelingSession['reported']>;
type Key = 'carbohydrateGrams' | 'fluidMillilitres' | 'sodiumMilligrams';

// Only confirmed zero servings can neutralize an unknown label. A partial sum
// is useful, but cannot establish a total or an hourly rate.
export function intake(
  items: readonly Line[],
  water: number | null,
  seconds: number | null,
  mode: 'planned' | 'reported' = 'reported',
): Totals {
  const planned = mode === 'planned';
  function measure(key: Key, unit: 'g' | 'mg' | 'ml'): Totals['fluid'] {
    const parts = items.flatMap((item) => {
      if (planned && item.unplanned) return [];
      const count = planned ? item.plannedServings : item.takenServings;
      const label = item[key];
      if (key === 'sodiumMilligrams' && label == null && count === 0) return [];
      return [count === 0 ? 0 : count === null || label == null ? null : label * count];
    });
    if (!planned && key === 'fluidMillilitres') parts.push(water);
    const known = parts.filter((p) => p !== null);
    const knownSubtotal = known.length ? known.reduce((a, b) => a + b, 0) : null;
    const total = known.length === parts.length ? knownSubtotal : null;
    return {
      unit,
      hourlyUnit: `${unit}/h`,
      total,
      knownSubtotal,
      coverage: total !== null ? 'complete' : knownSubtotal === null ? 'unknown' : 'partial',
      perHour: total !== null && seconds && seconds > 0 ? (total * 3600) / seconds : null,
    };
  }
  return {
    carbohydrate: measure('carbohydrateGrams', 'g'),
    fluid: measure('fluidMillilitres', 'ml'),
    sodium: measure('sodiumMilligrams', 'mg'),
  };
}

export function rehearsalIntake(log: Rehearsal, seconds: number | null) {
  return {
    items: log.items,
    waterMillilitres: log.extraFluidMillilitres,
    plannedSeconds: seconds,
    planned: log.items.length ? intake(log.items, null, seconds, 'planned') : null,
    reported: intake(log.items, log.extraFluidMillilitres, seconds),
  };
}

export function reviewIntake(review: RaceReview, seconds: number | null) {
  const items: Line[] = (review.planned?.fueling ?? []).map(({ id, ...item }) => ({
    ...item,
    takenServings: review.fueling.find((f) => f.fuelingId === id)?.takenServings ?? null,
  }));
  const plannedSeconds = review.planned?.estimate?.seconds ?? null;
  const planned = items.length ? intake(items, null, plannedSeconds, 'planned') : null;
  if (review.extraFuel) items.push({ ...review.extraFuel, unplanned: true, plannedServings: null });
  const waterMillilitres = review.extraFluidMillilitres ?? null;
  return {
    items,
    waterMillilitres,
    planned,
    plannedSeconds,
    reported:
      waterMillilitres !== null || items.some((i) => i.takenServings !== null)
        ? intake(items, waterMillilitres, seconds)
        : null,
  };
}

export function wholeTemperature(conditions: FuelingSession['conditions']) {
  const readings =
    conditions?.observations.flatMap((o) => {
      const t = o.values.temperature;
      if (o.stale || o.values.coverage.kind !== 'effort' || !t) return [];
      const c = t.unit === 'C' ? t.value : ((t.value - 32) * 5) / 9;
      return [c >= 20 ? ('warm' as const) : ('mild' as const)];
    }) ?? [];
  return new Set(readings).size === 1 ? readings[0] : undefined;
}

export const displayAmount = (value: number) => String(Math.round(value * 10) / 10);
const rates = (s: FuelingSession) =>
  [s.reported?.carbohydrate.perHour, s.reported?.fluid.perHour] as const;
function reason(
  row: FuelingSession,
  base: FuelingSession,
  temperature: FuelingQuery['temperature'],
) {
  if (!row.reported) return 'No intake report';
  if (row.sport === 'unknown' || base.sport === 'unknown') return 'Sport unknown';
  if (row.sport !== base.sport) return 'Different sport';
  if (!row.durationSeconds || !base.durationSeconds) return 'Duration unknown';
  if (Math.abs(row.durationSeconds - base.durationSeconds) > base.durationSeconds * 0.1)
    return 'Duration outside ±10%';
  if (row.terrain && base.terrain && row.terrain !== base.terrain) return 'Different terrain';
  const effort = row.feedback?.effort,
    ref = base.feedback?.effort;
  if (effort != null && ref != null && Math.abs(effort - ref) > 1)
    return 'Reported effort differs by more than one point';
  if (temperature && row.temperature !== temperature)
    return row.temperature
      ? 'Different temperature band'
      : 'No consistent whole-effort temperature';
  if (rates(row).every((v) => v == null)) return 'Hourly intake unknown';
  return null;
}
const comfort = {
  comfortable: 'a comfortable stomach',
  mild: 'mild discomfort',
  poor: 'poor comfort',
};
export function observation(rows: FuelingSession[]) {
  for (const [i, row] of rows.entries()) {
    const [carbs, fluid] = rates(row);
    if (carbs == null || fluid == null || !row.feedback?.stomach) continue;
    const other = rows
      .slice(i + 1)
      .find(
        (r) =>
          r.feedback?.stomach &&
          r.feedback.stomach !== row.feedback?.stomach &&
          rates(r)[0] === carbs &&
          rates(r)[1] === fluid,
      );
    if (other?.feedback?.stomach) {
      const label = (r: FuelingSession) =>
        r.date + (r.temperature ? ' (' + r.temperature + ')' : '');
      return `At ${displayAmount(carbs)} g/h and ${displayAmount(fluid)} ml/h you reported ${comfort[row.feedback.stomach]} on ${label(row)} and ${comfort[other.feedback.stomach]} on ${label(other)}.`;
    }
  }
  if (rows.length < 2) return 'Too few comparable sessions to establish a pattern.';
  const reports = rows.filter((s) => s.feedback?.stomach && rates(s)[0] != null);
  if (!reports.length)
    return 'No stomach reports with known carbohydrate rates in this comparison.';
  const band = rows.every((r) => r.temperature === 'warm')
    ? ' warm'
    : rows.every((r) => r.temperature === 'mild')
      ? ' mild'
      : '';
  const summaries = reports.flatMap((s, i) => {
    const amount = rates(s)[0]!;
    if (reports.findIndex((r) => rates(r)[0] === amount) !== i) return [];
    const matching = reports.filter((r) => rates(r)[0] === amount);
    if (matching.length === 1)
      return [displayAmount(amount) + ' g/h (' + comfort[s.feedback!.stomach!] + ')'];
    const count = matching.filter((r) => r.feedback?.stomach === 'comfortable').length;
    return [displayAmount(amount) + ' g/h (' + count + ' of ' + matching.length + ' comfortable)'];
  });
  return (
    'Reports across ' +
    rows.length +
    band +
    ' sessions included ' +
    summaries.slice(0, 3).join(', ') +
    (summaries.length > 3 ? ' and other rates.' : '.')
  );
}

export function compareFueling(
  rows: FuelingSession[],
  base: FuelingSession | undefined,
  temperature?: FuelingQuery['temperature'],
  identities?: ReadonlyMap<string, string>,
) {
  const sessions = rows.map((s) => ({
    ...s,
    excluded: base ? reason(s, base, temperature) : 'Select a session',
  }));
  if (identities) {
    const seen = new Set<string>();
    const focused = sessions.find((r) => r.id === base?.id);
    for (const row of focused ? [focused, ...sessions.filter((s) => s !== focused)] : sessions) {
      const identity = identities.get(row.id);
      if (!identity || row.excluded) continue;
      if (seen.has(identity)) row.excluded = 'Same effort already counted';
      seen.add(identity);
    }
  }
  const included = sessions.filter((r) => !r.excluded);
  const limitations = [
    'Same sport, within 10% of duration. Match known terrain and reported effort within one point. We skip checks for missing effort or terrain.',
    'Warm starts at 20 °C. Only consistent whole-effort reports or air estimates set a band. Watch readings and heat limitations stay separate.',
    'Observations cannot establish what caused a change in performance or comfort.',
  ];
  return {
    sessions,
    focusId: base?.id ?? null,
    included: included.length,
    excluded: rows.length - included.length,
    observation: observation(included),
    limitations,
  };
}
