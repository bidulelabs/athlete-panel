import type {
  ProposalReviewAction,
  EntityChange,
  Period,
  Profile,
  RaceScenario,
} from '@athlete-panel/contracts';
import type { ReviewEntityChange } from './proposal-weeks';
import { dateLabel, distance, duration } from '@athlete-panel/ui';
import { targetRangeLabel, weekTargets } from '../training/public/shared';

export const proposalDateOptions = { weekday: 'short', day: 'numeric', month: 'short' } as const;

export function compactDistance(meters: number, units: 'metric' | 'imperial') {
  const text = distance(meters, units);
  if (meters > 0 && text.startsWith('0.0 ')) return text.replace('0.0', '<0.1');
  return text.replace('.0 ', ' ');
}

export const compactTime = (seconds: number) =>
  seconds > 0 && seconds < 60 ? `${seconds}s` : duration(seconds);

export const editedWeekFacts = (phase: Period) =>
  Object.keys(phase.editedWeeks).map((monday) => {
    const dayInsidePhase = monday <= phase.endDate ? monday : phase.endDate;
    const hours = weekTargets([phase], dayInsidePhase)!.weeklyDurationSeconds;
    return `week of ${dateLabel(monday, proposalDateOptions)} edited${hours ? ` to ${targetRangeLabel(hours, duration)}` : ''}`;
  });
const searchableDate = (date: string | null | undefined) =>
  date ? `${date} ${dateLabel(date, proposalDateOptions)}` : '';

export function changeType(change: EntityChange): string {
  const record = change.after ?? change.before;
  return change.entity === 'event' && record && 'kind' in record
    ? (record.kind ?? 'event')
    : change.entity;
}

export const typeLabels: Record<string, string> = {
  workout: 'Workout',
  race: 'Race',
  goal: 'Goal',
  note: 'Note',
  plan: 'Plan',
  other: 'Event',
  event: 'Event',
  activity: 'Activity',
  health: 'Health record',
  injury: 'Injury',
  profile: 'Profile',
  objective: 'Objective',
  period: 'Phase',
  racePlan: 'Race plan',
  rehearsal: 'Fueling rehearsal',
  condition: 'Effort report',
  benchmark: 'Benchmark',
  raceLink: 'Race recording',
  raceReview: 'Race result',
  raceScenario: 'Race scenario',
};
export const changeAction = (change: EntityChange) =>
  !change.before ? 'create' : !change.after ? 'delete' : 'update';
const jsonWithSortedKeys = (value: unknown) =>
  JSON.stringify(value, (_key, nested) =>
    nested && typeof nested === 'object' && !Array.isArray(nested)
      ? Object.fromEntries(
          Object.entries(nested).sort(([first], [second]) => first.localeCompare(second)),
        )
      : nested,
  );
function profileTitle(before: Profile | null, after: Profile | null) {
  if (!before || !after) return 'Profile';
  const fields = Object.keys({ ...before, ...after }) as (keyof Profile)[];
  const changed = fields.filter(
    (field) =>
      field !== 'revision' &&
      jsonWithSortedKeys(before[field]) !== jsonWithSortedKeys(after[field]),
  );
  if (changed.length === 1) {
    if (changed[0] === 'equipmentPreferences') return 'Equipment and training locations';
    if (changed[0] === 'nutrition') return 'Nutrition settings';
    if (changed[0] === 'coachingPreferences') return 'Coaching preferences';
  }
  return 'Profile';
}
export function changeTitle(change: EntityChange) {
  const record = change.after ?? change.before;
  if (change.entity === 'profile')
    return profileTitle(change.before as Profile | null, change.after as Profile | null);
  if (change.entity === 'benchmark' && record && 'name' in record) return record.name;
  if (change.entity === 'raceScenario' && record) return (record as RaceScenario).name;
  return record && 'title' in record
    ? record.title
    : record && 'bodyPart' in record
      ? record.bodyPart
      : record && 'role' in record
        ? record.name
        : (typeLabels[changeType(change)] ?? change.entity);
}

export function undatedGroupTitle(changes: readonly EntityChange[]) {
  const entities = new Set(changes.map((change) => change.entity));
  const names = [
    entities.has('objective') && 'Training objectives',
    entities.has('benchmark') && 'Benchmarks',
    entities.has('racePlan') && 'Race plan',
    entities.has('raceScenario') && 'Race scenarios',
    entities.has('profile') && changeTitle(changes.find((c) => c.entity === 'profile')!),
    entities.has('injury') && 'Injuries',
  ].filter(Boolean);
  return entities.size === names.length ? names.join(' · ') : 'Plans';
}

export function typeCounts(changes: readonly EntityChange[]) {
  const counts = new Map<string, number>();
  for (const change of changes) {
    const type = changeType(change);
    counts.set(type, (counts.get(type) ?? 0) + 1);
  }
  return [...counts].map(([type, count]) => ({ type, count }));
}

export function describeTypes(
  changes: readonly (EntityChange & { reviewAction?: ProposalReviewAction })[],
) {
  const corrections = changes.filter((c) => c.reviewAction?.kind === 'sportCorrection').length;
  const links = changes.filter((c) => c.reviewAction?.kind === 'activityLink').length;
  const others = typeCounts(
    corrections || links
      ? changes.filter((c) => !c.reviewAction || c.reviewAction.kind === 'change')
      : changes,
  )
    .map(
      ({ type, count }) =>
        `${count} ${(typeLabels[type] ?? type).toLowerCase()}${count === 1 ? '' : 's'}`,
    )
    .join(' · ');
  return [
    corrections && String(corrections) + ' sport correction' + (corrections === 1 ? '' : 's'),
    links && String(links) + ' activity link' + (links === 1 ? '' : 's'),
    others,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function matchesChange(
  change: ReviewEntityChange,
  query: string,
  type: string,
  action: string,
) {
  if ((type && changeType(change) !== type) || (action && changeAction(change) !== action))
    return false;
  const needle = query.trim().toLocaleLowerCase();
  if (!needle) return true;
  const search = [
    ...[change.before, change.after].flatMap((record) =>
      record
        ? [
            'title' in record ? record.title : '',
            'sport' in record ? record.sport : '',
            'sportSubgroup' in record ? record.sportSubgroup?.replaceAll('_', ' ') : '',
            'date' in record ? searchableDate(record.date) : '',
            'startDate' in record ? searchableDate(record.startDate) : '',
          ]
        : [],
    ),
    typeLabels[changeType(change)],
    changeTitle(change),
    searchableDate(change.beforeEffectiveDate),
    searchableDate(change.afterEffectiveDate),
    searchableDate(change.scheduledDates?.before),
    searchableDate(change.scheduledDates?.after),
  ]
    .join(' ')
    .toLocaleLowerCase();
  return search.includes(needle);
}
