import { equipmentRows } from './equipment-review';
import {
  racePriorityLabels,
  raceTypeLabels,
  thresholdSourceText,
  type Profile,
  type RacePlan,
  type RacePriority,
  type RaceType,
  type Workout,
  type Limiters,
} from '@athlete-panel/contracts';
import {
  describeLimiters,
  equipmentName,
  locationLabel,
  formatPace,
  strengthLoadChanges,
} from '../training/public/shared';
import {
  isPerformedDateChange,
  noProposalNames,
  type ProposalNames,
  type ReviewEntityChange,
} from './proposal-weeks';

export interface ReviewRow {
  field: string;
  before: string;
  after: string;
  fields?: { field: string; value: string }[];
  fieldsSide?: 'before' | 'after';
}
const labels: Record<string, string> = {
  raceType: 'Race type',
  heartRateZones: 'Heart rate zones',
  restingHeartRateBpm: 'Resting heart rate',
  maxHeartRateBpm: 'Maximum heart rate',
  coachingPreferences: 'Coaching preferences',
  ambition: 'Training ambition',
  variety: 'Exercise variety',
  feedback: 'Feedback',
  limiters: 'What limited you',
  limiterNote: 'Private feedback note',
  progress: 'Progress history',
  tolerated: 'Tolerated activities',
  limitations: 'Remaining limitations',
  injuryId: 'Injury ID',
  durationSeconds: 'Duration',
  distanceMeters: 'Distance',
  startDate: 'Start date',
  endDate: 'End date',
  order: 'Position in day',
  steps: 'Intervals',
  endsOnLapButton: 'Ends on lap button',
  sport: 'Sport group',
  sportSubgroup: 'Sport subgroup',
  plannedElevationGainMeters: 'Planned elevation gain',
  elevationGainMeters: 'Elevation gain',
  exercises: 'Strength exercises',
  trainingLocationId: 'Training location',
  equipmentId: 'Equipment',
  unitWeightKg: 'Weight per item',
  weightKg: 'Weight',
  kind: 'Type',
  times: 'Repetitions',
  target: 'Target',
  min: 'Minimum',
  max: 'Maximum',
  schedule: 'Schedule',
  planId: 'Plan',
  day: 'Day in plan',
  body: 'Note text',
  notes: 'Notes',
  beforeEffectiveDate: 'Calendar date',
  afterEffectiveDate: 'Calendar date',
  weeklyDurationSeconds: 'Weekly hours',
  weeklyDistanceMeters: 'Weekly distance',
  weeklyElevationGainMeters: 'Weekly climbing',
  editedWeeks: 'Edited weeks',
  firstWeek: 'First week',
  lastWeek: 'Last week',
  eventId: 'Race',
  workoutId: 'Session',
  openQuestions: 'Open questions',
  fromMeters: 'From',
  toMeters: 'To',
  writtenFor: 'Written for',
  courseId: 'Course',
  startTime: 'Start time',
  finishCutoff: 'Finish cutoff',
  stations: 'Aid stations',
  gear: 'Gear',
  where: 'Where',
  dayOffset: 'Days after race day',
  stopSeconds: 'Planned stop',
  verified: 'Confirmed',
  dropBag: 'Drop bag',
  everyMinutes: 'Every',
  carbohydrateGramsPerHour: 'Carbohydrate',
  fluidMillilitresPerHour: 'Fluid',
  sodiumMilligramsPerHour: 'Sodium',
  productId: 'Product',
  daysBefore: 'Days before',
  carbohydrateGrams: 'Carbohydrate',
  fluidMillilitres: 'Fluid',
  sodiumMilligrams: 'Sodium',
  caffeineMilligrams: 'Caffeine',
  carryCapacityMillilitres: 'Carry capacity',
  usualPerHour: 'Usual per hour',
  goalPerHour: 'Goal per hour',
};
const listItemLabels: Record<string, string> = {
  protocols: 'Protocol',
  links: 'Attempt',
  progress: 'Progress update',
  exercises: 'Exercise',
  equipment: 'Equipment',
  pacing: 'Section',
  assumptions: 'Assumption',
  openQuestions: 'Open question',
  stations: 'Aid station',
  gear: 'Gear item',
  dropBag: 'Item',
  schedule: 'Row',
  cues: 'Cue',
  products: 'Product',
};
type ItemSay = (key: string) => string | undefined;
const itemFacts: Record<string, (say: ItemSay, item: Record<string, unknown>) => unknown[]> = {
  stations: (say) => [say('name'), say('distanceMeters')],
  pacing: (say) => [say('name'), `${say('fromMeters')} to ${say('toMeters')}`],
  gear: (say) => [say('name'), say('where')],
  exercises: (say) => [say('name'), say('sets') && `${say('sets')} sets`],
  steps: (say, item) => [
    say('kind'),
    item.kind === 'repeat'
      ? `${say('times')} times`
      : (say('durationSeconds') ?? say('distanceMeters')),
  ],
  products: (say) => [
    say('kind'),
    say('carbohydrateGrams') && `${say('carbohydrateGrams')} carbohydrate`,
  ],
  schedule: (say) => [say('productId'), say('everyMinutes') && `every ${say('everyMinutes')}`],
  dropBag: (say) => [say('productId'), say('servings') && `${say('servings')} servings`],
  cues: (say) => [say('when')],
};
const heartRateZoneText = (upperBounds: number[]) =>
  upperBounds.length ? `${upperBounds.join(', ')} bpm` : 'Not set';
const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object';
const unitsByField: Record<string, string> = {
  carbohydrateGramsPerHour: 'g per hour',
  fluidMillilitresPerHour: 'ml per hour',
  sodiumMilligramsPerHour: 'mg per hour',
  everyMinutes: 'min',
  restingHeartRateBpm: 'bpm',
  maxHeartRateBpm: 'bpm',
};
const nutritionAmountUnits: Record<string, string> = {
  carbohydrateGrams: 'g',
  fluidMillilitres: 'ml',
  sodiumMilligrams: 'mg',
  caffeineMilligrams: 'mg',
  carryCapacityMillilitres: 'ml',
};
const readable = (key: string) =>
  labels[key] ??
  key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/^./, (first) => first.toUpperCase());
const words: Record<string, string> = {
  race: 'Race',
  goal: 'Goal',
  base: 'Base',
  build: 'Build',
  peak: 'Peak',
  taper: 'Taper',
  other: 'Other',
  gel: 'Gel',
  drink: 'Drink',
  food: 'Food',
  rest: 'Rest day',
  workout: 'Training session',
  independent: 'Independent workout',
  plan: 'Plan workout',
  warmup: 'Warm-up',
  cooldown: 'Cool-down',
  work: 'Work',
  recovery: 'Recovery',
  repeat: 'Repeat group',
  heartRateBpm: 'Heart rate',
  powerWatts: 'Power',
  powerPercentFtp: 'Fixed percentage of FTP',
  powerRampPercentFtp: 'Power ramp (% FTP)',
  paceSecondsPerKilometer: 'Pace',
  rpe: 'Perceived effort (1–10)',
};
function paceBoundTexts(
  before: unknown,
  after: unknown,
  units: 'metric' | 'imperial',
): [string, string] | null {
  if (typeof before !== 'number' || typeof after !== 'number') return null;
  const unitName = units === 'imperial' ? 'mi' : 'km';
  const writings = [
    (value: number) => `${formatPace(value, units)} / ${unitName}`,
    (value: number) => `${formatPace(value, units, true)} / ${unitName}`,
    (value: number) => `${value} s/km`,
  ];
  const writing = writings.find((write) => write(before) !== write(after));
  return writing ? [writing(before), writing(after)] : null;
}
export function reviewDistance(value: number, units: 'metric' | 'imperial') {
  return `${Number((value / (units === 'imperial' ? 1609.344 : 1000)).toPrecision(10))} ${units === 'imperial' ? 'mi' : 'km'}`;
}

export function reviewDuration(value: number) {
  const hours = Math.floor(value / 3600),
    minutes = Math.floor((value % 3600) / 60),
    seconds = value % 60;
  return [hours && `${hours} h`, minutes && `${minutes} min`, (seconds || !value) && `${seconds} s`]
    .filter(Boolean)
    .join(' ');
}

function valueText(
  value: unknown,
  leafKey: string,
  parent: Record<string, unknown>,
  units: 'metric' | 'imperial',
  names: ProposalNames,
  side: 'before' | 'after',
  missingProductName: string,
  path: string[],
) {
  const weeklyField = path.find((part) => part.startsWith('weekly'));
  const key = weeklyField && ['min', 'max'].includes(leafKey) ? weeklyField : leafKey;
  if (value === undefined) return 'Not present';
  if (value === null && nutritionAmountUnits[key]) return 'Unknown';
  if (value === null) return key.toLowerCase().includes('date') ? 'Unscheduled' : 'Not set';
  if (value === '') return 'Empty';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key === 'trainingLocationId' && typeof value === 'string')
    return locationLabel(names.equipment, value);
  if (key === 'equipmentId' && typeof value === 'string')
    return equipmentName({
      equipmentId: value,
      customName: typeof parent.customName === 'string' ? parent.customName : undefined,
    });
  if (['planId', 'eventId', 'workoutId'].includes(key) && typeof value === 'string')
    return names.records[value] ?? value;
  if (key === 'productId' && typeof value === 'string')
    return (
      (side === 'before' ? names.productsBefore : names.productsAfter)[value] ?? missingProductName
    );
  if (typeof value === 'number') {
    if (parent.kind === 'powerPercentFtp' || parent.kind === 'powerRampPercentFtp')
      return `${value}% FTP`;
    if (unitsByField[key]) return `${value} ${unitsByField[key]}`;
    if (nutritionAmountUnits[key])
      return `${value} ${nutritionAmountUnits[key]}${path.some((part) => part === 'usualPerHour' || part === 'goalPerHour') ? ' per hour' : ''}`;
    if (key.endsWith('Seconds')) return reviewDuration(value);
    if (key === 'weightKg' || key === 'unitWeightKg')
      return `${Number((value * (units === 'imperial' ? 2.2046226218 : 1)).toPrecision(10))} ${units === 'imperial' ? 'lb' : 'kg'}`;
    if (/ElevationGainMeters$/i.test(key))
      return `${Number((value * (units === 'imperial' ? 3.28084 : 1)).toPrecision(10))} ${units === 'imperial' ? 'ft' : 'm'}`;
    if (key.endsWith('Meters')) return reviewDistance(value, units);
    if (key === 'min' || key === 'max') {
      if (parent.kind === 'heartRateBpm') return `${value} bpm`;
      if (parent.kind === 'powerWatts') return `${value} W`;
      if (parent.kind === 'rpe') return `${value} / 10`;
      if (parent.kind === 'paceSecondsPerKilometer')
        return `${formatPace(value, units)} / ${units === 'imperial' ? 'mi' : 'km'}`;
    }
  }
  if (Array.isArray(value)) return value.length ? String(value) : 'None';
  if (key === 'priority') return racePriorityLabels[value as RacePriority] ?? String(value);
  if (key === 'raceType') return raceTypeLabels[value as RaceType] ?? String(value);
  return key === 'kind' || key === 'role' ? (words[String(value)] ?? String(value)) : String(value);
}

/** Walk every field, including unknown additions; only identity/revision metadata is folded away. */
export function proposalRows(
  change: ReviewEntityChange,
  units: 'metric' | 'imperial' = 'metric',
  names: ProposalNames = noProposalNames,
  missingProductName = 'Product no longer in your profile',
): ReviewRow[] {
  const rows: ReviewRow[] = [];
  const productNameAt = (index: number) =>
    [change.after, change.before]
      .map((profile) => (profile as Profile | null)?.nutrition?.products[index]?.name)
      .find(Boolean);
  let collapsingItems = true;
  const fieldLabel = (path: string[]) =>
    path
      .map((part, index) =>
        /^\d+$/.test(part)
          ? `${listItemLabels[path[index - 1]!] ?? 'Step'} ${Number(part) + 1}${path[index - 1] === 'products' ? ` (${productNameAt(Number(part))})` : ''}`
          : path.length === 1 && part === 'notes' && change.entity === 'workout'
            ? 'Workout description'
            : part === 'schedule' && path[0] === 'nutrition'
              ? 'Food schedule'
              : path[index - 1] === 'editedWeeks'
                ? `Week of ${part}`
                : readable(part),
      )
      .join(' · ');
  const visit = (
    before: unknown,
    after: unknown,
    path: string[],
    beforeParent: Record<string, unknown> = {},
    afterParent: Record<string, unknown> = {},
  ) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    const key = path.at(-1) ?? '';
    if (path.join('.') === 'completion.feedback.limiters') {
      rows.push({
        field: 'What limited you',
        before: describeLimiters(before as Limiters),
        after: describeLimiters(after as Limiters),
      });
      return;
    }
    if (change.entity === 'profile' && path.length === 1 && key === 'equipmentPreferences') {
      rows.push(
        ...equipmentRows(
          (change.before as Profile | null)?.equipmentPreferences,
          (change.after as Profile | null)?.equipmentPreferences,
          units === 'imperial',
        ),
      );
      return;
    }
    if (change.entity === 'profile' && path.length === 1 && key === 'heartRateZones') {
      for (const sport of ['cycling', 'running'] as const) {
        const [was, now] = [before, after].map(
          (zones) => (zones as Profile['heartRateZones'] | undefined)?.[sport] ?? [],
        );
        if (JSON.stringify(was) !== JSON.stringify(now))
          rows.push({
            field: `${labels.heartRateZones} · ${sport === 'cycling' ? 'Cycling' : 'Running'}`,
            before: heartRateZoneText(was!),
            after: heartRateZoneText(now!),
          });
      }
      return;
    }
    if (change.entity === 'profile' && path.length === 1 && key === 'thresholdSources') {
      const sourceNames = {
        maxHeartRate: labels.maxHeartRateBpm,
        restingHeartRate: labels.restingHeartRateBpm,
        heartRateZones: labels.heartRateZones,
      } as const;
      for (const [name, label] of Object.entries(sourceNames) as [
        keyof typeof sourceNames,
        string,
      ][]) {
        const [was, now] = [before, after].map(
          (sources) => (sources as Profile['thresholdSources'] | undefined)?.[name],
        );
        if (JSON.stringify(was) !== JSON.stringify(now))
          rows.push({
            field: `${label} source`,
            before: was ? thresholdSourceText(was, new Date().getFullYear()) : 'Not recorded',
            after: now ? thresholdSourceText(now, new Date().getFullYear()) : 'Not recorded',
          });
      }
      return;
    }
    if (
      change.entity === 'workout' &&
      path.length === 2 &&
      path[0] === 'completion' &&
      (key === 'strengthLoads' || key === 'strengthSets')
    ) {
      for (const { label, before, after } of strengthLoadChanges(
        change.before as Workout | null,
        change.after as Workout | null,
        units === 'imperial',
        key,
      ))
        rows.push({ field: label, before, after });
      return;
    }
    if (path.length === 1 && ['id', 'revision', 'progressEntryOrder'].includes(key)) return;
    if ((path[0] === 'stations' || path[0] === 'exercises' || path[0] === 'gear') && key === 'id')
      return;
    if (path[0] === 'gear' && key === 'packed') return;
    if (path[1] === 'products' && key === 'id') return;
    if (
      before === undefined &&
      (after === null || after === '' || (Array.isArray(after) && !after.length))
    )
      return;
    const itemAdded = before === undefined && isRecord(after);
    const itemRemoved = after === undefined && isRecord(before);
    if (collapsingItems && /^\d+$/.test(key) && (itemAdded || itemRemoved)) {
      const item = (itemAdded ? after : before) as Record<string, unknown>;
      const itemKeys = Object.keys(item);
      if (itemKeys.length) {
        const label = fieldLabel(path);
        const side = itemAdded ? 'after' : 'before';
        const say: ItemSay = (name) =>
          item[name] == null || item[name] === ''
            ? undefined
            : valueText(item[name], name, item, units, names, side, missingProductName, [
                ...path,
                name,
              ]);
        const facts = (itemFacts[path.at(-2) ?? ''] ?? ((say) => [say('name'), say('title')]))(
          say,
          item,
        )
          .filter(Boolean)
          .join(', ');
        const rowsBeforeItem = rows.length;
        collapsingItems = false;
        for (const child of itemKeys)
          visit(
            itemAdded ? undefined : item[child],
            itemAdded ? item[child] : undefined,
            [...path, child],
            itemAdded ? {} : item,
            itemAdded ? item : {},
          );
        collapsingItems = true;
        const fields = rows.splice(rowsBeforeItem).map((row) => ({
          field: row.field.slice(label.length + 3),
          value: itemAdded ? row.after : row.before,
        }));
        const shown = facts || (itemAdded ? 'Added' : 'Removed');
        rows.push({
          field: label,
          before: itemAdded ? 'Not present' : shown,
          after: itemAdded ? shown : 'Not present',
          ...(fields.length && { fields, fieldsSide: side }),
        });
        return;
      }
    }
    if (isRecord(before) || isRecord(after)) {
      const left = isRecord(before) ? before : {},
        right = isRecord(after) ? after : {};
      const keys = [...new Set([...Object.keys(left), ...Object.keys(right)])];
      if (keys.length) {
        for (const child of keys) visit(left[child], right[child], [...path, child], left, right);
        return;
      }
    }
    const paceBounds =
      (key === 'min' || key === 'max') &&
      beforeParent.kind === 'paceSecondsPerKilometer' &&
      afterParent.kind === 'paceSecondsPerKilometer'
        ? paceBoundTexts(before, after, units)
        : null;
    const savedRaceHadNoType =
      change.entity === 'event' &&
      path.length === 1 &&
      key === 'raceType' &&
      change.before !== null &&
      beforeParent.kind === 'race' &&
      before === undefined;
    rows.push({
      field: fieldLabel(path),
      before:
        paceBounds?.[0] ??
        valueText(
          savedRaceHadNoType ? 'trail' : before,
          key,
          beforeParent,
          units,
          names,
          'before',
          missingProductName,
          path,
        ),
      after:
        paceBounds?.[1] ??
        valueText(after, key, afterParent, units, names, 'after', missingProductName, path),
    });
  };
  visit(change.before ?? {}, change.after ?? {}, []);
  if (change.entity === 'racePlan') {
    const gearAfter = (change.after as RacePlan | null)?.gear ?? [];
    const sameGearEntry = (first: RacePlan['gear'][number], second: RacePlan['gear'][number]) =>
      first.name === second.name &&
      first.where === second.where &&
      first.mandatory === second.mandatory;
    const gearLabel = (item: RacePlan['gear'][number]) =>
      [item.name, item.where, item.mandatory && 'mandatory'].filter(Boolean).join(', ');
    ((change.before as RacePlan | null)?.gear ?? []).forEach((item, index) => {
      if (!item.packed) return;
      const afterIndex = gearAfter.findIndex((kept) => kept.id === item.id);
      const tickMovesToAnotherEntry =
        afterIndex !== -1 && afterIndex !== index && !sameGearEntry(gearAfter[afterIndex]!, item);
      if (afterIndex === -1 || tickMovesToAnotherEntry)
        rows.push({
          field: `${labels.gear} · ${listItemLabels.gear} ${index + 1} · Packed (${gearLabel(item)})`,
          before: 'Yes',
          after:
            afterIndex === -1
              ? 'Not kept'
              : `Moved to gear item ${afterIndex + 1} (${gearLabel(gearAfter[afterIndex]!)})`,
        });
    });
  }
  const calendar = change.scheduledDates ?? {
    before: change.beforeEffectiveDate,
    after: change.afterEffectiveDate,
  };
  if (calendar.before !== calendar.after && !isPerformedDateChange(change))
    rows.unshift({
      field: 'Calendar date',
      before: calendar.before ?? 'Unscheduled',
      after: calendar.after ?? 'Unscheduled',
    });
  return rows;
}
