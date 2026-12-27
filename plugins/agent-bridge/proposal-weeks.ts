import type { EntityChange, Plan, ProposalDetails, Profile } from '@athlete-panel/contracts';
import { startOfWeek, type WeekStartsOn } from '../../packages/ui/src/calendar-dates';
import { scheduleDate } from '../training/public/shared';

type ReviewDates = { before: string | null; after: string | null };
export type ReviewEntityChange<T extends EntityChange = EntityChange> = T & {
  readyForZwift?: boolean;
  scheduledDates?: ReviewDates;
};

/** Resolve inherited dates from both plan snapshots before the review is filtered or grouped. */
export function withPlanScheduleDates(changes: ProposalDetails['changes']) {
  const movedPlans = new Map<string, { before: Plan; after: Plan }>();
  for (const { entity, id, before, after } of changes) {
    if (entity === 'plan' && before && after && before.startDate !== after.startDate)
      movedPlans.set(id, { before, after });
  }
  if (!movedPlans.size) return changes;
  return changes.map((change) => {
    const { entity, before, after } = change;
    if (entity !== 'workout' || !before || !after) return change;
    const previous = before.schedule,
      next = after.schedule;
    if (previous.kind !== 'plan' || next.kind !== 'plan' || previous.planId !== next.planId)
      return change;
    const plan = movedPlans.get(next.planId);
    if (!plan) return change;
    return {
      ...change,
      scheduledDates: {
        before: scheduleDate(previous, [plan.before]),
        after: scheduleDate(next, [plan.after]),
      },
    };
  });
}

export function recordDates(change: ReviewEntityChange): ReviewDates {
  if (change.scheduledDates) return change.scheduledDates;
  if (change.entity === 'raceReview')
    return {
      before: change.before && 'raceDate' in change.before ? change.before.raceDate : null,
      after: change.after && 'raceDate' in change.after ? change.after.raceDate : null,
    };
  if (change.entity === 'event' || change.entity === 'raceLink')
    return {
      before: change.before && 'date' in change.before ? change.before.date : null,
      after: change.after && 'date' in change.after ? change.after.date : null,
    };
  if (change.entity === 'objective' || change.entity === 'period')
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
export function isPerformedDateChange(change: ReviewEntityChange): boolean {
  const { before, after } = change;
  if (
    change.scheduledDates ||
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
  datesLeft: readonly string[] = [],
) {
  const weeks = new Map<string | null, { changes: Change[]; datesLeft: string[] }>();
  const groupOf = (weekStart: string | null) => {
    if (!weeks.has(weekStart)) weeks.set(weekStart, { changes: [], datesLeft: [] });
    return weeks.get(weekStart)!;
  };
  for (const change of changes) {
    const date = calendarDate(change);
    groupOf(date && startOfWeek(date, weekStartsOn)).changes.push(change);
  }
  for (const date of datesLeft) groupOf(startOfWeek(date, weekStartsOn)).datesLeft.push(date);
  return [...weeks]
    .map(([weekStart, group]) => ({
      weekStart,
      changes: group.changes.sort((a, b) =>
        (calendarDate(a) ?? '').localeCompare(calendarDate(b) ?? ''),
      ),
      datesLeft: group.datesLeft,
    }))
    .sort((a, b) => (a.weekStart ?? '').localeCompare(b.weekStart ?? ''));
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

export interface ProposalNames {
  equipment?: Profile['equipmentPreferences'];
  records: Record<string, string>;
  productsBefore: Record<string, string>;
  productsAfter: Record<string, string>;
}
export const noProposalNames: ProposalNames = {
  records: {},
  productsBefore: {},
  productsAfter: {},
};

export function namesById(
  workspace: {
    plans: readonly { id: string; title: string }[];
    events: readonly { id: string; title: string }[];
    workouts: readonly { id: string; title: string }[];
    profile?: { nutrition?: { products: readonly ProductForName[] } } | null;
  },
  changes: readonly EntityChange[],
): ProposalNames {
  const profileChange = changes.find((change) => change.entity === 'profile');
  const profileBefore = (profileChange ? profileChange.before : workspace.profile) as
    Profile | null | undefined;
  const profileAfter = (profileChange ? profileChange.after : workspace.profile) as
    Profile | null | undefined;
  const titles = planTitlesById(workspace.plans, changes);
  for (const record of [...workspace.events, ...workspace.workouts])
    titles[record.id] = record.title;
  for (const change of changes) {
    const record = change.entity === 'event' ? (change.after ?? change.before) : null;
    if (record && 'title' in record) titles[record.id] = record.title;
  }
  return {
    records: titles,
    ...(profileAfter?.equipmentPreferences ? { equipment: profileAfter.equipmentPreferences } : {}),
    productsBefore: productNamesById(profileBefore?.nutrition?.products ?? []),
    productsAfter: productNamesById(profileAfter?.nutrition?.products ?? []),
  };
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
export function groupChangesByMonth<Change extends EntityChange>(
  changes: readonly Change[],
  datesLeft: readonly string[] = [],
) {
  const months = new Map<string | null, { changes: Change[]; datesLeft: string[] }>();
  const groupOf = (month: string | null) => {
    if (!months.has(month)) months.set(month, { changes: [], datesLeft: [] });
    return months.get(month)!;
  };
  for (const change of [...changes].sort((a, b) =>
    (calendarDate(a) ?? '').localeCompare(calendarDate(b) ?? ''),
  ))
    groupOf(calendarDate(change)?.slice(0, 7) ?? null).changes.push(change);
  for (const date of datesLeft) groupOf(date.slice(0, 7)).datesLeft.push(date);
  return [...months]
    .map(([month, group]) => ({ month, changes: group.changes, datesLeft: group.datesLeft }))
    .sort((a, b) => (a.month ?? '').localeCompare(b.month ?? ''));
}

export function summarizeProposal(changes: readonly EntityChange[]) {
  const dates = changes
    .flatMap((change) =>
      [
        recordDates(change).before,
        recordDates(change).after,
        change.beforeEffectiveDate,
        change.afterEffectiveDate,
        ...(change.entity === 'plan'
          ? [change.before, change.after].map((record) =>
              record && 'startDate' in record ? record.startDate : null,
            )
          : []),
        ...(change.entity === 'objective'
          ? [change.before, change.after].map((r) => (r && 'reviewDate' in r ? r.reviewDate : null))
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
