import { describe, expect, it } from 'vitest';
import { emptyWorkspace, type Activity, type CommandInput } from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { summarizeRange, weeklySummary } from '../../plugins/training/summary';
import { startOfWeek } from '../../packages/ui/src/calendar-dates';
import { historyFields } from '../../plugins/training/history-summary';

const id = (value: number) => `00000000-0000-4000-8000-${value.toString().padStart(12, '0')}`;
const owner = { actor: 'owner' as const };
const activity: Activity = {
  id: id(9),
  revision: 1,
  provider: 'garmin',
  externalId: 'ride',
  title: 'Ride',
  sport: 'cycling',
  startedAt: '2026-10-24T23:30:00Z',
  localDate: '2026-10-25',
  dateSource: 'provider',
  durationSeconds: 3600,
  distanceMeters: 30000,
  elevationMeters: null,
  averageHeartRateBpm: null,
};
const range = { startDate: '2026-10-19', endDate: '2026-10-25' };

function fixture() {
  const commands: CommandInput[] = [
    {
      action: 'workout.create',
      values: {
        id: id(1),
        title: 'Ride',
        sport: 'cycling',
        schedule: { kind: 'independent', date: '2026-10-24' },
        durationSeconds: 5400,
        distanceMeters: 40000,
      },
    },
    {
      action: 'workout.create',
      values: {
        id: id(2),
        title: 'Run',
        sport: 'running',
        schedule: { kind: 'independent', date: '2026-10-24' },
        durationSeconds: 1800,
        distanceMeters: 5000,
        order: 2,
      },
    },
    {
      action: 'workout.complete',
      id: id(1),
      expectedRevision: 1,
      values: {
        status: 'completed',
        performedDate: '2026-10-25',
        durationSeconds: 3000,
        distanceMeters: 25000,
      },
    },
    {
      action: 'workout.complete',
      id: id(2),
      expectedRevision: 1,
      values: {
        status: 'partial',
        performedDate: '2026-10-24',
        durationSeconds: 1200,
        distanceMeters: 3000,
        reason: 'Time',
      },
    },
  ];
  const state = applyCommands(emptyWorkspace(), commands, owner).state;
  state.activities.push(activity);
  return state;
}

describe('planned and actual volume', () => {
  it('moves Sunday actuals into the next week without changing their recorded dates', () => {
    const state = fixture();
    const before = JSON.stringify(state);
    const monday = weeklySummary(state, startOfWeek('2026-10-25', 1));
    const sunday = weeklySummary(state, startOfWeek('2026-10-25', 0));
    expect(monday.planned.durationSeconds.value).toBe(7200);
    expect(monday.actual.durationSeconds.value).toBe(7800);
    expect(sunday.planned.sessions).toBe(0);
    expect(sunday.actual.durationSeconds.value).toBe(6600);
    expect(JSON.stringify(state)).toBe(before);
  });
  it('counts manual-only actuals and separates sports', () => {
    const state = fixture();
    state.activities = [];
    const summary = weeklySummary(state, range.startDate);
    expect(summary.planned.durationSeconds.value).toBe(7200);
    expect(summary.actual.durationSeconds.value).toBe(4200);
    expect(summary.actual.distanceMeters.cycling.value).toBe(25000);
    expect(summary.actual.distanceMeters.running.value).toBe(3000);
  });
  it('keeps subtype-specific duplicate warnings for separate manual logs', () => {
    const state = fixture();
    const ride = state.workouts.find((w) => w.id === id(1))!;
    const warnings = () => summarizeRange(state, range).possibleDuplicateWorkoutIds;
    ride.sportSubgroup = 'road_biking';
    expect(warnings()).toEqual([]);
    state.activities = [{ ...activity, sportSubgroup: 'gravel_cycling' }];
    expect(warnings()).toEqual([]);
    ride.sportSubgroup = 'gravel_cycling';
    expect(warnings()).toEqual([ride.id]);
    ride.sportSubgroup = null;
    expect(warnings()).toEqual([ride.id]);
  });
  it('counts a linked pair once and never resurrects manual actuals on unlink', () => {
    const state = fixture();
    expect(summarizeRange(state, range).possibleDuplicateWorkoutIds).toEqual([id(1)]);
    const linked = applyCommands(
      state,
      [{ action: 'workout.link', id: id(1), expectedRevision: 1, activityId: id(9) }],
      owner,
    ).state;
    expect(summarizeRange(linked, range).actual.durationSeconds.value).toBe(4800);
    expect(summarizeRange(linked, range).actual.sessions).toBe(2);
    const unlinked = applyCommands(
      linked,
      [{ action: 'workout.unlink', id: id(1), expectedRevision: 2 }],
      owner,
    ).state;
    expect(summarizeRange(unlinked, range).actual.durationSeconds.value).toBe(4800);
    expect(summarizeRange(unlinked, range).actual.sessions).toBe(2);
    expect(summarizeRange(unlinked, range).possibleDuplicateWorkoutIds).toEqual([]);
  });
  it('uses performed/import-local dates instead of planned or UTC dates', () => {
    const state = fixture();
    state.activities = [];
    const saturday = summarizeRange(state, { startDate: '2026-10-24', endDate: '2026-10-24' });
    expect(saturday.planned.sessions).toBe(2);
    expect(saturday.actual.sessions).toBe(1);
    state.activities.push(activity);
    expect(
      summarizeRange(state, { startDate: '2026-10-25', endDate: '2026-10-25' }).actual.sessions,
    ).toBe(2);
  });
  it('distinguishes known zero, missing metrics and empty history', () => {
    const empty = summarizeRange(emptyWorkspace(), range);
    expect(empty.actual.durationSeconds).toEqual({ value: 0, knownCount: 0, missingCount: 0 });
    const state = emptyWorkspace();
    state.activities.push({ ...activity, durationSeconds: null, distanceMeters: 0 });
    const summary = summarizeRange(state, range);
    expect(summary.actual.durationSeconds).toEqual({ value: null, knownCount: 0, missingCount: 1 });
    expect(summary.actual.distanceMeters.cycling).toEqual({
      value: 0,
      knownCount: 1,
      missingCount: 0,
    });
  });
  it('defensively deduplicates provider identity, excludes skipped volume and rejects reversed ranges', () => {
    const state = emptyWorkspace();
    state.activities.push(activity, { ...activity, id: id(10) });
    expect(summarizeRange(state, range).actual.sessions).toBe(1);
    expect(() => summarizeRange(state, { startDate: '2026-10-25', endDate: '2026-10-19' })).toThrow(
      /precede/,
    );
    const manual = fixture();
    manual.activities = [];
    const skipped = applyCommands(
      manual,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 1,
          values: { status: 'skipped', performedDate: '2026-10-25' },
        },
      ],
      owner,
    ).state;
    expect(summarizeRange(skipped, range).actual.sessions).toBe(1);
  });
});

describe('manual elevation gain in Recent changes', () => {
  const completeWith = (elevationGainMeters: number | null, expectedRevision = 1) =>
    applyCommands(
      fixture(),
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision,
          values: {
            status: 'completed',
            performedDate: '2026-10-25',
            durationSeconds: 3000,
            elevationGainMeters,
          },
        },
      ],
      owner,
    );
  it('lists the saved elevation gain in metres or feet', () => {
    const { changes } = completeWith(600);
    const rows = (units: 'metric' | 'imperial') =>
      historyFields(
        changes.find((change) => change.entity === 'workout')!,
        units,
        [],
      );
    expect(rows('metric')).toContainEqual({
      label: 'Recorded elevation gain',
      before: 'Not set',
      after: '600 m',
    });
    expect(rows('imperial')).toContainEqual({
      label: 'Recorded elevation gain',
      before: 'Not set',
      after: '1968.504 ft',
    });
  });
  const elevationEdit = (from: number, to: number, units: 'metric' | 'imperial') => {
    const first = completeWith(from);
    const second = applyCommands(
      first.state,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: first.state.workouts.find((row) => row.id === id(1))!.revision,
          values: {
            status: 'completed',
            performedDate: '2026-10-25',
            durationSeconds: 3000,
            elevationGainMeters: to,
          },
        },
      ],
      owner,
    );
    return historyFields(
      second.changes.find((row) => row.entity === 'workout')!,
      units,
      [],
    );
  };
  it('shows an edit that only changes the elevation gain', () => {
    expect(elevationEdit(600, 750, 'metric')).toEqual([
      { label: 'Recorded elevation gain', before: '600 m', after: '750 m' },
    ]);
  });
  it('tells apart two elevation gains that round to the same whole unit', () => {
    expect(elevationEdit(600.1, 600.4, 'metric')).toEqual([
      { label: 'Recorded elevation gain', before: '600.1 m', after: '600.4 m' },
    ]);
    expect(elevationEdit(600, 600.1, 'imperial')).toEqual([
      { label: 'Recorded elevation gain', before: '1968.504 ft', after: '1968.832 ft' },
    ]);
  });
  it('tells apart two elevation gains that still collide at three decimals', () => {
    expect(elevationEdit(600.10001, 600.10002, 'metric')).toEqual([
      { label: 'Recorded elevation gain', before: '600.10001 m', after: '600.10002 m' },
    ]);
    expect(elevationEdit(600.10001, 600.10002, 'imperial')).toEqual([
      {
        label: 'Recorded elevation gain',
        before: '1968.8320538057742 ft',
        after: '1968.832086614173 ft',
      },
    ]);
  });
  it('tells apart two elevation gains that collide at ten decimals', () => {
    expect(elevationEdit(600.10000000001, 600.10000000002, 'metric')).toEqual([
      { label: 'Recorded elevation gain', before: '600.10000000001 m', after: '600.10000000002 m' },
    ]);
    expect(elevationEdit(600.10000000001, 600.10000000002, 'imperial')).toEqual([
      {
        label: 'Recorded elevation gain',
        before: '1968.832020997408 ft',
        after: '1968.8320209974408 ft',
      },
    ]);
  });
  it('shows the stored metres when two elevation gains give the same feet', () => {
    expect(elevationEdit(1000.0000000000003, 1000.0000000000005, 'imperial')).toEqual([
      {
        label: 'Recorded elevation gain',
        before: '1000.0000000000003 m',
        after: '1000.0000000000005 m',
      },
    ]);
  });
});

describe('manual elevation gain', () => {
  const rideValues = {
    status: 'completed',
    performedDate: '2026-10-25',
    durationSeconds: 3000,
    distanceMeters: 25000,
  } as const;
  const withElevation = (elevationGainMeters: number) => {
    const state = fixture();
    state.activities = [];
    return applyCommands(
      state,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 1,
          values: { ...rideValues, elevationGainMeters },
        },
      ],
      owner,
    ).state;
  };
  it('adds a manual completion to the week and to its sport in the breakdown', () => {
    const summary = summarizeRange(withElevation(600), range);
    expect(summary.actual.elevationMeters.cycling).toEqual({
      value: 600,
      knownCount: 1,
      missingCount: 0,
    });
    expect(summary.actual.elevationMeters.running).toEqual({
      value: null,
      knownCount: 0,
      missingCount: 1,
    });
    const cycling = summary.sportBreakdown.find((row) => row.sport === 'cycling');
    expect(cycling!.actual.elevationMeters.value).toBe(600);
  });
  it('keeps a recorded zero as a known zero', () => {
    expect(summarizeRange(withElevation(0), range).actual.elevationMeters.cycling).toEqual({
      value: 0,
      knownCount: 1,
      missingCount: 0,
    });
  });
  it('lets the linked activity elevation win and never brings the manual value back on unlink', () => {
    const state = withElevation(600);
    state.activities.push({ ...activity, elevationMeters: 1000 });
    const linked = applyCommands(
      state,
      [{ action: 'workout.link', id: id(1), expectedRevision: 2, activityId: id(9) }],
      owner,
    ).state;
    expect(linked.workouts[0]!.completion).not.toHaveProperty('elevationGainMeters');
    expect(summarizeRange(linked, range).actual.elevationMeters.cycling.value).toBe(1000);
    const unlinked = applyCommands(
      linked,
      [{ action: 'workout.unlink', id: id(1), expectedRevision: 3 }],
      owner,
    ).state;
    expect(summarizeRange(unlinked, range).actual.elevationMeters.cycling.value).toBe(1000);
  });
  it('refuses a manual elevation gain on a linked completion and keeps one that was not sent', () => {
    const state = fixture();
    state.activities = [{ ...activity, elevationMeters: 1000 }];
    const linked = applyCommands(
      state,
      [{ action: 'workout.link', id: id(1), expectedRevision: 1, activityId: id(9) }],
      owner,
    ).state;
    const activityValues = {
      status: 'completed',
      performedDate: activity.localDate,
      durationSeconds: activity.durationSeconds,
      distanceMeters: activity.distanceMeters,
    } as const;
    expect(() =>
      applyCommands(
        linked,
        [
          {
            action: 'workout.complete',
            id: id(1),
            expectedRevision: 2,
            values: { ...activityValues, elevationGainMeters: 600 },
          },
        ],
        owner,
      ),
    ).toThrow(/elevation gain/);
    const saved = applyCommands(
      linked,
      [{ action: 'workout.complete', id: id(1), expectedRevision: 2, values: activityValues }],
      owner,
    ).state;
    expect(saved.workouts[0]!.completion).not.toHaveProperty('elevationGainMeters');
  });
  it('stores nothing for an empty elevation gain, and clears a saved one with null', () => {
    const untouched = fixture();
    untouched.activities = [];
    const saved = applyCommands(
      untouched,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 1,
          values: { ...rideValues, elevationGainMeters: null },
        },
      ],
      owner,
    ).state;
    expect(saved.workouts[0]!.completion).toEqual(untouched.workouts[0]!.completion);
    const cleared = applyCommands(
      withElevation(600),
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 2,
          values: { ...rideValues, elevationGainMeters: null },
        },
      ],
      owner,
    ).state;
    expect(cleared.workouts[0]!.completion).toEqual(untouched.workouts[0]!.completion);
  });
  it('changes nothing when the same elevation gain is saved again', () => {
    const again = applyCommands(
      withElevation(600),
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 2,
          values: { ...rideValues, elevationGainMeters: 600 },
        },
      ],
      owner,
    );
    expect(again.changes).toEqual([]);
  });
  it('keeps the saved elevation gain when a later save does not send it, and drops it when skipped', () => {
    const state = withElevation(600);
    const notesOnly = applyCommands(
      state,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 2,
          values: { ...rideValues, reason: 'Windy' },
        },
      ],
      owner,
    ).state;
    expect(notesOnly.workouts[0]!.completion!.elevationGainMeters).toBe(600);
    const skipped = applyCommands(
      notesOnly,
      [
        {
          action: 'workout.complete',
          id: id(1),
          expectedRevision: 3,
          values: { status: 'skipped', performedDate: '2026-10-25', elevationGainMeters: 600 },
        },
      ],
      owner,
    ).state;
    expect(skipped.workouts[0]!.completion).not.toHaveProperty('elevationGainMeters');
    expect(summarizeRange(skipped, range).actual.elevationMeters.cycling).toEqual({
      value: 0,
      knownCount: 0,
      missingCount: 0,
    });
  });
});
