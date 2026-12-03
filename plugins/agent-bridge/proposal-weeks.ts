import type { EntityChange } from '@athlete-panel/contracts';
import { startOfWeek, type WeekStartsOn } from '../../packages/ui/src/calendar-dates';

export function recordDates(change: EntityChange): { before: string | null; after: string | null } {
  if (change.entity === 'event')
    return {
      before: change.before && 'date' in change.before ? change.before.date : null,
      after: change.after && 'date' in change.after ? change.after.date : null,
    };
  if (change.entity === 'period')
    return {
      before: change.before && 'startDate' in change.before ? change.before.startDate : null,
      after: change.after && 'startDate' in change.after ? change.after.startDate : null,
    };
  return { before: change.beforeEffectiveDate ?? null, after: change.afterEffectiveDate ?? null };
}
export const calendarDate = (change: EntityChange) => {
  const dates = recordDates(change);
  return dates.after ?? dates.before;
};

/** A log can have two review dates even though its position in the plan is unchanged. */
export function isPerformedDateChange(change: EntityChange): boolean {
  const { before, after } = change;
  if (
    change.entity !== 'workout' ||
    !before ||
    !('completion' in before) ||
    !after ||
    !('completion' in after) ||
    !after.completion ||
    change.beforeEffectiveDate === change.afterEffectiveDate ||
    change.afterEffectiveDate !== after.completion.performedDate ||
    before.completion?.performedDate === after.completion.performedDate
  )
    return false;
  const previous = before.schedule,
    next = after.schedule;
  return previous.kind === 'independent'
    ? next.kind === 'independent' && previous.date === next.date
    : next.kind === 'plan' && previous.planId === next.planId && previous.day === next.day;
}

export function groupChangesByWeek<Change extends EntityChange>(
  changes: readonly Change[],
  weekStartsOn: WeekStartsOn,
) {
  const weeks = new Map<string | null, Change[]>();
  const changesByDate = [...changes].sort((a, b) =>
    (calendarDate(a) ?? '').localeCompare(calendarDate(b) ?? ''),
  );
  for (const change of changesByDate) {
    const date = calendarDate(change);
    const weekStart = date && startOfWeek(date, weekStartsOn);
    if (!weeks.has(weekStart)) weeks.set(weekStart, []);
    weeks.get(weekStart)!.push(change);
  }
  return [...weeks].map(([weekStart, weekChanges]) => ({ weekStart, changes: weekChanges }));
}

export function planTitlesById(
  plans: readonly { id: string; title: string }[],
  changes: readonly EntityChange[],
): Record<string, string> {
  const titles = Object.fromEntries(plans.map((plan) => [plan.id, plan.title]));
  for (const change of changes) {
    const plan = change.entity === 'plan' ? (change.after ?? change.before) : null;
    if (plan && 'title' in plan) titles[plan.id] = plan.title;
  }
  return titles;
}

export function namesById(
  workspace: {
    plans: readonly { id: string; title: string }[];
    events: readonly { id: string; title: string }[];
    workouts: readonly { id: string; title: string }[];
    profile?: { nutrition?: { products: readonly ProductForName[] } } | null;
  },
  changes: readonly EntityChange[],
): Record<string, string> {
  const titles = planTitlesById(workspace.plans, changes);
  for (const record of [...workspace.events, ...workspace.workouts])
    titles[record.id] = record.title;
  for (const change of changes) {
    const record = change.entity === 'event' ? (change.after ?? change.before) : null;
    if (record && 'title' in record) titles[record.id] = record.title;
  }
  Object.assign(titles, productNamesById(workspace.profile?.nutrition?.products ?? []));
  return titles;
}

interface ProductForName {
  id: string;
  name: string;
  kind: string;
  carbohydrateGrams: number | null;
}
function productNamesById(products: readonly ProductForName[]): Record<string, string> {
  const carbohydrateText = (product: ProductForName) =>
    product.carbohydrateGrams === null ? 'carbs unknown' : `${product.carbohydrateGrams} g carbs`;
  const details: ((product: ProductForName) => string)[] = [
    carbohydrateText,
    (product) => product.kind,
    (product) => `${product.kind}, ${carbohydrateText(product)}`,
  ];
  const names: Record<string, string> = {};
  for (const product of products) {
    const sameName = products.filter((other) => other.name === product.name);
    const detail = details.find(
      (describe) => new Set(sameName.map(describe)).size === sameName.length,
    );
    names[product.id] =
      sameName.length === 1
        ? product.name
        : detail
          ? `${product.name} (${detail(product)})`
          : `${product.name} (${sameName.indexOf(product) + 1})`;
  }
  return names;
}

/** Month membership follows each record's resulting date (previous date for deletions).
 * A week crossing a month is shown in both months, with only that month's records. */
export function groupChangesByMonth<Change extends EntityChange>(changes: readonly Change[]) {
  const months = new Map<string | null, Change[]>();
  for (const change of [...changes].sort((a, b) =>
    (calendarDate(a) ?? '').localeCompare(calendarDate(b) ?? ''),
  )) {
    const month = calendarDate(change)?.slice(0, 7) ?? null;
    if (!months.has(month)) months.set(month, []);
    months.get(month)!.push(change);
  }
  return [...months].map(([month, items]) => ({ month, changes: items }));
}

export function summarizeProposal(changes: readonly EntityChange[]) {
  const dates = changes
    .flatMap((change) =>
      [
        recordDates(change).before,
        recordDates(change).after,
        ...(change.entity === 'plan'
          ? [change.before, change.after].map((record) =>
              record && 'startDate' in record ? record.startDate : null,
            )
          : []),
        ...(change.entity === 'period'
          ? [change.before, change.after].map((record) =>
              record && 'endDate' in record ? record.endDate : null,
            )
          : []),
      ].filter((date): date is string => Boolean(date)),
    )
    .sort();
  const sports = new Set<string>();
  for (const change of changes) {
    for (const record of [change.before, change.after])
      if (record && 'sport' in record && record.sport) sports.add(record.sport);
  }
  return {
    from: dates.at(0),
    to: dates.at(-1),
    sports: [...sports].sort(),
    added: changes.filter((change) => !change.before).length,
    changed: changes.filter((change) => change.before && change.after).length,
    deleted: changes.filter((change) => !change.after).length,
  };
}
