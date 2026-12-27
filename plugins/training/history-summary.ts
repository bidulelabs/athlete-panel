import {
  activityProviderLabel,
  sportSelectionLabel,
  sportTypeLabel,
  type AuditEntry,
  type Completion,
  type EntityChange,
  type Plan,
  type Workout,
} from '@athlete-panel/contracts';
import { strengthLoadChanges } from './strength-loads';
import { dateLabel, distance, duration } from '@athlete-panel/ui';

const labels: Record<string, string> = {
  durationSeconds: 'Duration',
  distanceMeters: 'Distance',
  plannedElevationGainMeters: 'Planned elevation gain',
  startDate: 'Start date',
  endDate: 'End date',
  notes: 'Notes',
  body: 'Note text',
  steps: 'Intervals',
  exercises: 'Strength exercises',
  trainingLocationId: 'Training location',
  order: 'Position in day',
  sport: 'Sport group',
  sportSubgroup: 'Sport subgroup',
  importedSport: 'Sport source',
  completion: 'Completion',
};
export const entityNames: Partial<Record<EntityChange['entity'], string>> = {
  objectiveReport: 'objective follow-up',
  condition: 'effort conditions',
  racePlan: 'race plan',
  rehearsal: 'fueling rehearsal',
  raceScenario: 'race scenario',
  raceLink: 'race recording',
  raceReview: 'race review',
};
const readable = (key: string) =>
  labels[key] ?? key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (s) => s.toUpperCase());

export function recordName(change: EntityChange) {
  const value = change.after ?? change.before;
  if (change.entity === 'benchmark' && value && 'name' in value) return value.name;
  if (value && 'title' in value) return value.title;
  if (value && 'displayName' in value) return value.displayName;
  return readable(entityNames[change.entity] ?? change.entity);
}

export function changedFields(change: EntityChange) {
  const before = (change.before ?? {}) as Record<string, unknown>;
  const after = (change.after ?? {}) as Record<string, unknown>;
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
    (key) =>
      !['id', 'revision', 'progressEntryOrder'].includes(key) &&
      JSON.stringify(before[key]) !== JSON.stringify(after[key]),
  );
}

export function historyRecords(entry: AuditEntry) {
  return entry.changes.filter(
    (change) =>
      !change.before ||
      !change.after ||
      changedFields(change).length > 0 ||
      (change.entity === 'workout' && entry.workoutFileChanges?.includes(change.id)) ||
      change.beforeEffectiveDate !== change.afterEffectiveDate,
  );
}

function sportSource(record: EntityChange['before']) {
  if (!record || !('importedSport' in record) || !record.importedSport) return 'Imported sport';
  const recorded = { provider: record.provider, ...record.importedSport };
  return `Athlete correction · Recorded as ${sportSelectionLabel(recorded)}`;
}

function elevationGainText(meters: number, units: 'metric' | 'imperial', decimals?: number) {
  const converted = meters / (units === 'imperial' ? 0.3048 : 1);
  const shown = decimals === undefined ? converted : Number(converted.toFixed(decimals));
  return `${shown} ${units === 'imperial' ? 'ft' : 'm'}`;
}

function distinctElevationGainTexts(
  before: number,
  after: number,
  units: 'metric' | 'imperial',
): [string, string] {
  for (const decimals of [3, undefined]) {
    const texts: [string, string] = [
      elevationGainText(before, units, decimals),
      elevationGainText(after, units, decimals),
    ];
    if (texts[0] !== texts[1]) return texts;
  }
  return [elevationGainText(before, 'metric'), elevationGainText(after, 'metric')];
}

export function valueText(
  value: unknown,
  key: string,
  units: 'metric' | 'imperial',
  plans: Plan[],
): string | null {
  if (value == null || value === '') return key === 'startDate' ? 'Unscheduled' : 'Not set';
  if ((key === 'sport' || key === 'sportSubgroup') && typeof value === 'string')
    return sportTypeLabel(value);
  if (key === 'schedule' && typeof value === 'object' && 'kind' in value) {
    if (value.kind === 'independent' && 'date' in value) return dateLabel(String(value.date));
    if ('day' in value && 'planId' in value)
      return `${plans.find((plan) => plan.id === value.planId)?.title ?? 'Plan'} · Day ${value.day}`;
  }
  if (typeof value === 'object') return null;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (typeof value === 'number') {
    if (key === 'rpe') return `${value} / 10`;
    if (key.endsWith('Seconds')) return duration(value);
    if (key === 'distanceMeters') return distance(value, units);
    if (key === 'elevationGainMeters') return elevationGainText(value, units, 3);
    if (key === 'plannedElevationGainMeters')
      return `${Math.round(value * (units === 'imperial' ? 3.28084 : 1))} ${units === 'imperial' ? 'ft' : 'm'}`;
  }
  if (/Date$/.test(key) || key === 'date') return dateLabel(String(value));
  return String(value);
}

function completionFields(
  before: Completion | null,
  after: Completion | null,
  units: 'metric' | 'imperial',
  plans: Plan[],
) {
  const fields = [
    ['status', 'Completion'],
    ['performedDate', 'Performed date'],
    ['source', 'Completion source'],
    ['durationSeconds', 'Recorded duration'],
    ['distanceMeters', 'Recorded distance'],
    ['elevationGainMeters', 'Recorded elevation gain'],
    ['rpe', 'Perceived effort'],
    ['reason', 'Completion reason'],
    ['notes', 'Completion notes'],
    ['activityId', 'Linked activity'],
    ['linkMethod', 'Link method'],
  ] as const;
  function describe(completion: Completion | null, key: (typeof fields)[number][0]) {
    if (key === 'status') return completion ? readable(completion.status) : 'Planned';
    if (key === 'source' && completion)
      return completion.source === 'manual' ? 'Manual' : activityProviderLabel(completion.source);
    return valueText(completion?.[key], key, units, plans);
  }
  return fields.flatMap(([key, label]) => {
    const beforeElevation = before?.elevationGainMeters;
    const afterElevation = after?.elevationGainMeters;
    if (
      key === 'elevationGainMeters' &&
      typeof beforeElevation === 'number' &&
      typeof afterElevation === 'number'
    ) {
      if (beforeElevation === afterElevation) return [];
      const [previousText, nextText] = distinctElevationGainTexts(
        beforeElevation,
        afterElevation,
        units,
      );
      return [{ label, before: previousText, after: nextText }];
    }
    const previous = describe(before, key);
    const next = describe(after, key);
    return previous === next ? [] : [{ label, before: previous, after: next }];
  });
}

export function historyFields(change: EntityChange, units: 'metric' | 'imperial', plans: Plan[]) {
  const before = (change.before ?? {}) as Record<string, unknown>;
  const after = (change.after ?? {}) as Record<string, unknown>;
  // New/deleted items need identifying context; updates show every affected field.
  const keys = changedFields(change).filter((key) =>
    change.before && change.after
      ? true
      : ['startDate', 'schedule', 'sport', 'durationSeconds'].includes(key),
  );
  const rows = keys.flatMap((key) => {
    if (key === 'importedSport')
      return [
        {
          label: readable(key),
          before: sportSource(change.before),
          after: sportSource(change.after),
        },
      ];
    if (key === 'completion' && change.entity === 'workout')
      return [
        ...completionFields(
          change.before && 'completion' in change.before ? change.before.completion : null,
          change.after && 'completion' in change.after ? change.after.completion : null,
          units,
          plans,
        ),
        ...strengthLoadChanges(
          change.before as Workout | null,
          change.after as Workout | null,
          units === 'imperial',
        ),
      ];
    return [
      {
        label:
          key === 'notes' && change.entity === 'workout' ? 'Workout description' : readable(key),
        before: valueText(before[key], key, units, plans),
        after: valueText(after[key], key, units, plans),
      },
    ];
  });
  if (change.beforeEffectiveDate !== change.afterEffectiveDate)
    rows.unshift({
      label: 'Calendar date',
      before: valueText(change.beforeEffectiveDate, 'startDate', units, plans),
      after: valueText(change.afterEffectiveDate, 'startDate', units, plans),
    });
  return rows;
}
