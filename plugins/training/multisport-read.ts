import {
  multisportQuerySchema,
  multisportLoadSchema,
  type HistoryScope,
  type HistoryRecord,
  type MultisportLoad,
  type Profile,
} from '@athlete-panel/contracts';
import { historicalRecords } from '../../instance/history-services';
import { loadProfile } from '../../instance/services';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { addDays, todayInTimeZone } from './dates';
import { periodChange, loadPeriod, profileRange, type ReviewedWeek } from './multisport';
import { reviewTrainingWeek, reviewWindow, weeklyPhases } from './weekly-review';

type Window = NonNullable<ReturnType<typeof reviewWindow>>;

export async function weekRecords(
  tx: Transaction,
  scope: HistoryScope,
  { from, to }: Window,
  multisport?: true,
  sanitize?: (row: HistoryRecord, scope: HistoryScope) => HistoryRecord,
) {
  const workouts: ReviewedWeek['workouts'] = [];
  const activities: ReviewedWeek['activities'] = [];
  for (const category of ['workouts', 'activities'] as const) {
    if (!scope.categories.includes(category === 'workouts' ? 'training' : 'activities')) continue;
    const rows = await historicalRecords(
      tx,
      { category, from, to, section: 'core', facts: true, take: 1001, multisport },
      scope,
    );
    assert(rows.length <= 1000, 'response_too_large', 'Use paged history for this week.', 413);
    for (const raw of rows) {
      const row = sanitize ? sanitize(raw, scope) : raw;
      if (row.category === 'workouts') workouts.push(row);
      if (row.category === 'activities') activities.push(row);
    }
  }
  return { workouts, activities };
}

export async function multisportLoad(
  tx: Transaction,
  scope: HistoryScope,
  today: string,
  profile: Profile | null,
  current: ReviewedWeek,
  phases: Awaited<ReturnType<typeof weeklyPhases>> = [],
  sanitize?: (row: HistoryRecord, scope: HistoryScope) => HistoryRecord,
) {
  const { basis } = current.facts;
  const limits = profileRange(profile, scope);
  const result: MultisportLoad = {
    calculationVersion: 'multisport-v1',
    weekStartsOn: scope.weekStartsOn,
    ...(scope.categories.includes('context') && {
      units: profile?.units ?? 'metric',
      ...(basis.activities && { heartRateRange: limits ? 'current-profile' : 'unconfigured' }),
    }),
    current: loadPeriod(current, scope, limits),
    previous: null,
  };
  const phase = phases.find((p) => p.targets && p.from === basis.weekStart);
  if (phase?.targets)
    result.phase = {
      id: phase.id,
      revision: phase.revision,
      name: phase.name,
      targets: phase.targets,
    };
  // Use the very same weekdays. Never enlarge the scope or shorten only one side.
  let previous: ReviewedWeek | undefined;
  if (basis.weekStart >= '0001-01-08') {
    const from = addDays(basis.from, -7),
      to = addDays(basis.to, -7);
    if (!scope.from || scope.from <= from) {
      const window = reviewWindow(addDays(basis.weekStart, -7), { from, to })!;
      const rows = await weekRecords(tx, scope, window, true, sanitize);
      previous = {
        ...rows,
        facts: reviewTrainingWeek(window, today, scope, rows.workouts, rows.activities),
      };
      result.previous = loadPeriod(previous, scope, limits);
      result.change = periodChange(result.current, result.previous);
    }
  }
  return {
    load: multisportLoadSchema.parse(result),
    evidence: { limits, previous: previous?.workouts, recordings: previous?.activities },
  };
}

export function ownerMultisportLoad(body: unknown) {
  const { weekStart } = multisportQuerySchema.parse(body);
  return readSnapshot(async (tx) => {
    const profile = await loadProfile(tx);
    const today = todayInTimeZone(profile?.timezone);
    const scope: HistoryScope = {
      weekStartsOn: new Date(weekStart).getUTCDay() === 0 ? 0 : 1,
      from: null,
      to: today,
      categories: ['activities', 'training', 'context'],
      includePerformedExercises: true,
      includeNotes: false,
      includeFollowUp: true,
    };
    const range = reviewWindow(weekStart, scope);
    assert(range, 'out_of_scope', 'Select a week that has started.');
    const rows = await weekRecords(tx, scope, range, true);
    const facts = reviewTrainingWeek(range, today, scope, rows.workouts, rows.activities);
    const phases = await weeklyPhases(tx, reviewWindow(weekStart, { from: null, to: null })!);
    return (await multisportLoad(tx, scope, today, profile, { ...rows, facts }, phases)).load;
  });
}
