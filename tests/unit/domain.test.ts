import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  emptyWorkspace,
  type Activity,
  type CommandInput,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { applyCommands, DomainError, validateWorkspace } from '../../plugins/training/engine';
import {
  activityLocalDate,
  addDays,
  distanceFromMeters,
  distanceToMeters,
  effectiveDate,
} from '../../plugins/training/dates';

const id = (number: number) => `00000000-0000-4000-8000-${number.toString().padStart(12, '0')}`;
const owner = { actor: 'owner' as const };
const run = (state: WorkspaceState, commands: CommandInput[]) =>
  applyCommands(state, commands, owner);
function training(): WorkspaceState {
  return run(emptyWorkspace(), [
    { action: 'plan.create', values: { id: id(1), title: 'Build', startDate: '2026-10-19' } },
    {
      action: 'workout.create',
      values: {
        id: id(2),
        title: 'Ride',
        sport: 'cycling',
        schedule: { kind: 'plan', planId: id(1), day: 6 },
        durationSeconds: 3600,
        distanceMeters: 30000,
      },
    },
    {
      action: 'workout.create',
      values: {
        id: id(3),
        title: 'Run',
        sport: 'running',
        schedule: { kind: 'independent', date: '2026-10-24' },
        order: 2,
      },
    },
  ]).state;
}
function activity(): Activity {
  return {
    id: id(9),
    revision: 1,
    provider: 'garmin',
    externalId: 'activity-9',
    title: 'Morning ride',
    sport: 'cycling',
    startedAt: '2026-10-24T06:00:00Z',
    localDate: '2026-10-24',
    dateSource: 'provider',
    durationSeconds: 4000,
    distanceMeters: 32000,
    elevationMeters: null,
    averageHeartRateBpm: null,
  };
}

describe('pure training engine', () => {
  it('atomically rejects a batch and never changes its input', () => {
    const state = training();
    const copy = structuredClone(state);
    expect(() =>
      run(state, [
        {
          action: 'workout.update',
          id: id(2),
          expectedRevision: 1,
          values: { title: 'Would change' },
        },
        { action: 'workout.update', id: id(99), expectedRevision: 1, values: { title: 'Missing' } },
      ]),
    ).toThrow(DomainError);
    expect(state).toEqual(copy);
  });
  it('rejects stale revisions and increments each changed entity once per batch', () => {
    const state = training();
    expect(() =>
      run(state, [
        { action: 'workout.update', id: id(2), expectedRevision: 2, values: { title: 'Stale' } },
      ]),
    ).toThrow(/changed/);
    const result = run(state, [
      { action: 'workout.update', id: id(2), expectedRevision: 1, values: { title: 'New' } },
      {
        action: 'workout.update',
        id: id(2),
        expectedRevision: 1,
        values: { notes: 'Second change' },
      },
    ]);
    expect(result.state.workouts.find((item) => item.id === id(2))?.revision).toBe(2);
    expect(result.changes).toHaveLength(1);
    expect(result.changes.find((change) => change.id === id(2))?.before).toMatchObject({
      title: 'Ride',
    });
    expect(result.changes.find((change) => change.id === id(2))?.after).toMatchObject({
      title: 'New',
      notes: 'Second change',
    });
    expect(result.state.plans[0].revision).toBe(1);
    expect(
      run(result.state, [{ action: 'plan.delete', id: id(1), expectedRevision: 1 }]).state.workouts,
    ).not.toContainEqual(expect.objectContaining({ id: id(2) }));
  });
  it('resolves independent and plan-relative dates without stale copies', () => {
    const state = training();
    expect(effectiveDate(state.workouts[0], state.plans)).toBe('2026-10-24');
    const shifted = run(state, [
      {
        action: 'plan.update',
        id: id(1),
        expectedRevision: 1,
        values: { startDate: '2026-10-20' },
      },
    ]).state;
    expect(effectiveDate(shifted.workouts[0].schedule, shifted.plans)).toBe('2026-10-25');
    expect(effectiveDate(shifted.workouts[1], shifted.plans)).toBe('2026-10-24');
    const unscheduled = run(state, [
      { action: 'plan.update', id: id(1), expectedRevision: 1, values: { startDate: null } },
    ]).state;
    expect(effectiveDate(unscheduled.workouts[0], unscheduled.plans)).toBeNull();
    expect(unscheduled.workouts).toHaveLength(2);
  });
  it('expands plan date changes into child revisions and reviewable derived dates', () => {
    const state = training();
    const result = run(state, [
      {
        action: 'plan.update',
        id: id(1),
        expectedRevision: 1,
        values: { startDate: '2026-10-20' },
      },
    ]);
    expect(result.changes.find((change) => change.id === id(2))).toMatchObject({
      beforeEffectiveDate: '2026-10-24',
      afterEffectiveDate: '2026-10-25',
      before: { revision: 1 },
      after: { revision: 2 },
    });
    expect(() =>
      run(result.state, [
        {
          action: 'workout.update',
          id: id(2),
          expectedRevision: 1,
          values: { title: 'Stale date context' },
        },
      ]),
    ).toThrow(/changed/);
  });
  it('rejects completion on an unscheduled plan and preserves actual date independently', () => {
    const state = training();
    const pending = run(state, [
      { action: 'plan.update', id: id(1), expectedRevision: 1, values: { startDate: null } },
    ]).state;
    const complete: CommandInput = {
      action: 'workout.complete',
      id: id(2),
      expectedRevision: 1,
      values: { status: 'completed', performedDate: '2026-10-25', durationSeconds: 3000 },
    };
    expect(() => run(pending, [{ ...complete, expectedRevision: 2 }])).toThrow(/Schedule/);
    expect(run(state, [complete]).state.workouts[0].completion?.performedDate).toBe('2026-10-25');
  });
  describe('completion dates', () => {
    afterEach(() => vi.useRealTimers());
    const complete = (status: 'completed' | 'partial' | 'skipped', performedDate: string) =>
      ({
        action: 'workout.complete',
        id: id(3),
        expectedRevision: 1,
        values: { status, performedDate, reason: status === 'partial' ? 'Time' : '' },
      }) as CommandInput;
    it('refuses to log a completed or partial workout dated after today, but not a skipped one', () => {
      vi.useFakeTimers({ now: new Date('2026-10-25T12:00:00Z'), toFake: ['Date'] });
      const state = training();
      for (const status of ['completed', 'partial'] as const)
        expect(() => run(state, [complete(status, '2026-10-26')])).toThrow(
          expect.objectContaining({ code: 'FUTURE_COMPLETION' }),
        );
      expect(
        run(state, [complete('completed', '2026-10-25')]).state.workouts[1].completion,
      ).not.toBeNull();
      expect(
        run(state, [complete('skipped', '2026-10-26')]).state.workouts[1].completion?.status,
      ).toBe('skipped');
    });
    it.each([
      { timezone: 'Pacific/Auckland', now: '2026-10-25T12:00:00Z', accepted: true },
      { timezone: 'America/Los_Angeles', now: '2026-10-26T05:00:00Z', accepted: false },
    ])("decides today in the athlete's timezone ($timezone)", ({ timezone, now, accepted }) => {
      vi.useFakeTimers({ now: new Date(now), toFake: ['Date'] });
      const state = run(training(), [
        { action: 'profile.set', expectedRevision: null, values: { timezone } },
      ]).state;
      const logging = () => run(state, [complete('completed', '2026-10-26')]);
      if (accepted) expect(logging().state.workouts[1].completion).not.toBeNull();
      else expect(logging).toThrow(expect.objectContaining({ code: 'FUTURE_COMPLETION' }));
    });
  });
  it('guards history against whole-plan shifts, deletion and workout rescheduling', () => {
    const state = run(training(), [
      {
        action: 'workout.complete',
        id: id(2),
        expectedRevision: 1,
        values: { status: 'completed', performedDate: '2026-10-24', durationSeconds: 3600 },
      },
    ]).state;
    for (const command of [
      { action: 'plan.update', id: id(1), expectedRevision: 1, values: { startDate: null } },
      { action: 'plan.delete', id: id(1), expectedRevision: 1 },
      {
        action: 'workout.update',
        id: id(2),
        expectedRevision: 2,
        values: { schedule: { kind: 'independent', date: '2026-10-25' } },
      },
      { action: 'workout.delete', id: id(2), expectedRevision: 2 },
    ] as CommandInput[])
      expect(() => run(state, [command])).toThrow(/history|completion/i);
    expect(
      run(state, [
        {
          action: 'workout.update',
          id: id(3),
          expectedRevision: 1,
          values: { schedule: { kind: 'independent', date: '2026-10-25' } },
        },
      ]).state.workouts[1].schedule,
    ).toEqual({ kind: 'independent', date: '2026-10-25' });
  });
  describe('a plan with a logged session', () => {
    const planWithLoggedSession = () =>
      run(training(), [
        {
          action: 'workout.complete',
          id: id(2),
          expectedRevision: 1,
          values: { status: 'completed', performedDate: '2026-10-24', durationSeconds: 3600 },
        },
      ]).state;
    const updatePlan = (actor: 'owner' | 'agent', values: Record<string, unknown>) =>
      applyCommands(
        planWithLoggedSession(),
        [{ action: 'plan.update', id: id(1), expectedRevision: 1, values }] as CommandInput[],
        { actor },
      );
    it.each(['owner', 'agent'] as const)(
      'lets the %s change its title and description',
      (actor) => {
        expect(
          updatePlan(actor, { title: 'Build to April', description: 'Now ends in April' }).state
            .plans[0],
        ).toMatchObject({
          title: 'Build to April',
          description: 'Now ends in April',
          startDate: '2026-10-19',
          revision: 2,
        });
      },
    );
    it.each(['owner', 'agent'] as const)('refuses a new start date from the %s', (actor) => {
      for (const startDate of ['2026-10-20', null])
        expect(() => updatePlan(actor, { startDate })).toThrow(
          expect.objectContaining({ code: 'HISTORY_CONFLICT' }),
        );
    });
    it.each(['owner', 'agent'] as const)(
      'accepts the start date it already has from the %s',
      (actor) => {
        expect(
          updatePlan(actor, { title: 'Build to April', startDate: '2026-10-19' }).state.plans[0],
        ).toMatchObject({ title: 'Build to April', startDate: '2026-10-19' });
      },
    );
  });
  it('duplicates plans with deterministic child IDs and clears every completion/link', () => {
    const state = training();
    state.activities.push(activity());
    const linked = run(state, [
      { action: 'workout.link', id: id(2), expectedRevision: 1, activityId: id(9) },
    ]).state;
    const command: CommandInput = {
      action: 'plan.duplicate',
      id: id(1),
      expectedRevision: 1,
      values: { id: id(5), title: 'Next build', startDate: '2026-11-01' },
    };
    const first = run(linked, [command]);
    expect(first).toEqual(run(linked, [command]));
    const copy = first.state.workouts.find(
      (item) => item.schedule.kind === 'plan' && item.schedule.planId === id(5),
    );
    expect(copy).toMatchObject({
      title: 'Ride',
      completion: null,
      revision: 1,
      durationSeconds: 3600,
    });
    expect(copy?.id).not.toBe(id(2));
    expect(first.state.activities).toHaveLength(1);
  });
  it('records partial/skipped completion correctly and permits deliberate clearing', () => {
    expect(() =>
      run(training(), [
        {
          action: 'workout.complete',
          id: id(2),
          expectedRevision: 1,
          values: { status: 'partial', performedDate: '2026-10-24' },
        },
      ]),
    ).toThrow();
    const skipped = run(training(), [
      {
        action: 'workout.complete',
        id: id(2),
        expectedRevision: 1,
        values: {
          status: 'skipped',
          performedDate: '2026-10-24',
          durationSeconds: 4000,
          distanceMeters: 20000,
          rpe: 5,
        },
      },
    ]).state;
    expect(skipped.workouts[0].completion).toMatchObject({
      status: 'skipped',
      durationSeconds: null,
      distanceMeters: null,
      rpe: null,
    });
    expect(
      run(skipped, [{ action: 'workout.clearCompletion', id: id(2), expectedRevision: 2 }]).state
        .workouts[0].completion,
    ).toBeNull();
  });
  it.each(['garmin', 'apple-health'] as const)(
    'links %s, preserves feedback and unlinks without resurrecting manual actuals',
    (provider) => {
      const state = training();
      state.activities.push({ ...activity(), provider });
      const manual = run(state, [
        {
          action: 'workout.complete',
          id: id(2),
          expectedRevision: 1,
          values: {
            status: 'partial',
            performedDate: '2026-10-24',
            durationSeconds: 1200,
            feedback: { feeling: 'easy', discomfort: 'none' },
            reason: 'Time',
            rpe: 4,
          },
        },
      ]).state;
      const result = run(manual, [
        { action: 'workout.link', id: id(2), expectedRevision: 2, activityId: id(9) },
      ]);
      expect(result.state.workouts[0].completion).toMatchObject({
        source: provider,
        feedback: { feeling: 'easy', discomfort: 'none' },
        durationSeconds: 4000,
        rpe: 4,
      });
      expect(result.changes.find((change) => change.id === id(2))?.before).toMatchObject({
        completion: { durationSeconds: 1200 },
      });
      const unlinked = run(result.state, [
        { action: 'workout.unlink', id: id(2), expectedRevision: 3 },
      ]).state;
      expect(unlinked.workouts[0].completion).toBeNull();
      expect(unlinked.activities).toEqual(state.activities);
    },
  );
  it('rejects duplicate links, mismatched sport and implicit imported completion clearing', () => {
    const state = training();
    state.activities.push(activity());
    const linked = run(state, [
      { action: 'workout.link', id: id(2), expectedRevision: 1, activityId: id(9) },
    ]).state;
    expect(() =>
      run(linked, [{ action: 'workout.clearCompletion', id: id(2), expectedRevision: 2 }]),
    ).toThrow(/unlink/i);
    expect(() =>
      run(linked, [{ action: 'workout.link', id: id(3), expectedRevision: 1, activityId: id(9) }]),
    ).toThrow(/sport/);
    const withCopy = run(linked, [
      {
        action: 'workout.duplicate',
        id: id(2),
        expectedRevision: 2,
        values: { id: id(4), schedule: { kind: 'independent', date: '2026-10-24' } },
      },
    ]).state;
    expect(() =>
      run(withCopy, [
        { action: 'workout.link', id: id(4), expectedRevision: 1, activityId: id(9) },
      ]),
    ).toThrow(/already linked/);
  });
  it('annotates linked partial completion without overriding provider actuals', () => {
    const state = training();
    state.activities.push(activity());
    const linked = run(state, [
      { action: 'workout.link', id: id(2), expectedRevision: 1, activityId: id(9) },
    ]).state;
    const annotated = run(linked, [
      {
        action: 'workout.complete',
        id: id(2),
        expectedRevision: 2,
        values: {
          status: 'partial',
          performedDate: '2026-10-24',
          durationSeconds: 4000,
          distanceMeters: 32000,
          rpe: 8,
          reason: 'Stopped intervals early',
        },
      },
    ]).state;
    expect(annotated.workouts[0].completion).toMatchObject({
      source: 'garmin',
      activityId: id(9),
      status: 'partial',
      rpe: 8,
      durationSeconds: 4000,
      distanceMeters: 32000,
    });
    expect(
      run(annotated, [
        {
          action: 'workout.complete',
          id: id(2),
          expectedRevision: 3,
          values: { status: 'completed', performedDate: '2026-10-24', rpe: 7 },
        },
      ]).state.workouts[0].completion?.durationSeconds,
    ).toBe(4000);
    for (const values of [
      { status: 'skipped', performedDate: '2026-10-24' },
      { status: 'completed', performedDate: '2026-10-25' },
      { status: 'completed', performedDate: '2026-10-24', durationSeconds: 1 },
      { status: 'completed', performedDate: '2026-10-24', distanceMeters: 1 },
    ] as const)
      expect(() =>
        run(linked, [{ action: 'workout.complete', id: id(2), expectedRevision: 2, values }]),
      ).toThrow(/Unlink|Garmin/);
  });
  it('normalizes mixed-day ordering and audits changed siblings', () => {
    const state = training();
    const reordered = run(state, [
      {
        action: 'workout.reorder',
        date: '2026-10-24',
        workouts: [
          { id: id(3), expectedRevision: 1 },
          { id: id(2), expectedRevision: 1 },
        ],
      },
    ]);
    expect(reordered.changes).toHaveLength(2);
    expect(reordered.state.workouts.map((item) => [item.id, item.order, item.revision])).toEqual([
      [id(2), 2, 2],
      [id(3), 1, 2],
    ]);
    expect(() =>
      run(state, [
        {
          action: 'workout.reorder',
          date: '2026-10-24',
          workouts: [{ id: id(2), expectedRevision: 1 }],
        },
      ]),
    ).toThrow(/every workout/);
    const deleted = run(reordered.state, [
      { action: 'workout.delete', id: id(3), expectedRevision: 2 },
    ]);
    expect(deleted.state.workouts[0]).toMatchObject({ order: 1, revision: 3 });
    expect(deleted.changes).toHaveLength(2);
  });
  it('restricts agent event creation to explicit races and goals', () => {
    for (const kind of ['race', 'goal'] as const) {
      expect(
        applyCommands(
          emptyWorkspace(),
          [{ action: 'event.create', values: { title: 'Target', date: '2026-11-08', kind } }],
          { actor: 'agent' },
        ).state.events[0]?.kind,
      ).toBe(kind);
    }
    for (const kind of ['other', undefined] as const) {
      expect(() =>
        applyCommands(
          emptyWorkspace(),
          [{ action: 'event.create', values: { title: 'Target', date: '2026-11-08', kind } }],
          { actor: 'agent' },
        ),
      ).toThrow();
    }
    expect(() =>
      applyCommands(
        emptyWorkspace(),
        [{ action: 'event.delete', id: id(1), expectedRevision: 1 }],
        { actor: 'agent' },
      ),
    ).toThrow(/not available/);
  });
  it('lets an agent change an event into a race or goal, never into another kind', () => {
    const saved = applyCommands(
      emptyWorkspace(),
      [{ action: 'event.create', values: { id: id(1), title: 'Target', date: '2026-11-08' } }],
      { actor: 'owner' },
    ).state;
    const change = (values: Record<string, unknown>) =>
      applyCommands(
        saved,
        [{ action: 'event.update', id: id(1), expectedRevision: 1, values } as CommandInput],
        { actor: 'agent' },
      );
    expect(change({ kind: 'race', raceType: 'road', priority: 'A' }).state.events[0]).toMatchObject(
      { kind: 'race', raceType: 'road', priority: 'A' },
    );
    expect(change({ title: 'Renamed', date: '2026-11-15' }).state.events[0]).toMatchObject({
      title: 'Renamed',
      date: '2026-11-15',
    });
    expect(() => change({ kind: 'other' })).toThrow();
    expect(() => change({})).toThrow();
    expect(() => change({ raceType: 'road' })).toThrow();
  });
  it('keeps clearing completion owner-only and restricts agent prescription edits to pending workouts', () => {
    const state = training();
    expect(() =>
      applyCommands(
        state,
        [
          {
            action: 'workout.clearCompletion',
            id: id(2),
            expectedRevision: 1,
          },
        ],
        { actor: 'agent' },
      ),
    ).toThrow(/not available/);
    const completed = run(state, [
      {
        action: 'workout.complete',
        id: id(2),
        expectedRevision: 1,
        values: { status: 'completed', performedDate: '2026-10-24' },
      },
    ]).state;
    expect(() =>
      applyCommands(
        completed,
        [{ action: 'workout.update', id: id(2), expectedRevision: 2, values: { title: 'No' } }],
        { actor: 'agent' },
      ),
    ).toThrow(/pending/);
    expect(
      applyCommands(
        state,
        [
          {
            action: 'workout.update',
            id: id(2),
            expectedRevision: 1,
            values: { durationSeconds: 1800 },
          },
        ],
        { actor: 'agent' },
      ).state.workouts[0].durationSeconds,
    ).toBe(1800);
  });
  it('validates context records and rejects backwards injury dates after a partial update', () => {
    const state = run(emptyWorkspace(), [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: { displayName: 'Owner', timezone: 'Europe/Paris' },
      },
      { action: 'event.create', values: { id: id(1), title: 'Race', date: '2026-11-01' } },
      { action: 'injury.create', values: { id: id(2), bodyPart: 'Knee', startDate: '2026-10-24' } },
      {
        action: 'note.create',
        values: {
          id: id(3),
          title: 'Rest',
          body: 'Easy week',
          schedule: { kind: 'independent', date: '2026-10-24' },
        },
      },
    ]).state;
    expect(state.profile?.revision).toBe(1);
    expect(() =>
      run(state, [
        {
          action: 'injury.update',
          id: id(2),
          expectedRevision: 1,
          values: { endDate: '2026-10-20' },
        },
      ]),
    ).toThrow(/End date/);
    expect(() =>
      run(state, [{ action: 'profile.set', expectedRevision: null, values: {} }]),
    ).toThrow(/changed/);
    expect(validateWorkspace(state)).toEqual(state);
  });
});

describe('a workout created from an activity', () => {
  const createAndLink = (
    state: WorkspaceState,
    linked: Activity,
    planned: Partial<Activity> = {},
  ) =>
    run(state, [
      {
        action: 'workout.create',
        values: {
          id: id(20),
          title: linked.title,
          sport: linked.sport,
          sportSubgroup: linked.sportSubgroup ?? null,
          schedule: { kind: 'independent', date: linked.localDate },
          durationSeconds: linked.durationSeconds,
          distanceMeters: linked.distanceMeters,
          ...planned,
        },
      },
      { action: 'workout.link', id: id(20), expectedRevision: 1, activityId: linked.id },
    ]);
  it('is created and linked in one batch', () => {
    const state = training();
    state.activities.push(activity());
    const created = createAndLink(state, activity()).state.workouts.find(
      (workout) => workout.id === id(20),
    );
    expect(created).toMatchObject({
      schedule: { kind: 'independent', date: '2026-10-24' },
      completion: { activityId: id(9), durationSeconds: 4000, distanceMeters: 32000 },
    });
  });
  it('fails whole when the activity is already linked, leaving no workout behind', () => {
    const state = training();
    state.activities.push(activity());
    const linked = run(state, [
      { action: 'workout.link', id: id(2), expectedRevision: 1, activityId: id(9) },
    ]).state;
    expect(() => createAndLink(linked, activity())).toThrow(DomainError);
    expect(linked.workouts.find((workout) => workout.id === id(20))).toBeUndefined();
  });
});

describe('profile.set', () => {
  const week = {
    monday: 3600,
    tuesday: 0,
    wednesday: 5400,
    thursday: 0,
    friday: 0,
    saturday: 7200,
    sunday: 10800,
  };
  const workspaceWithSavedProfile = () =>
    run(emptyWorkspace(), [
      {
        action: 'profile.set',
        expectedRevision: null,
        values: {
          displayName: 'Synthetic owner',
          timezone: 'America/New_York',
          weekStartsOnPreference: 'monday',
          goals: 'Base season',
          ftpWatts: 250,
          heartRateZones: { cycling: [120, 140], running: [125, 145, 160] },
          weeklyAvailability: week,
        },
      },
    ]).state;

  it('changes only the fields it sends', () => {
    const state = workspaceWithSavedProfile();
    const goalsOnly = run(state, [
      { action: 'profile.set', expectedRevision: 1, values: { goals: 'Spring marathon' } },
    ]);
    expect(goalsOnly.state.profile).toEqual({
      ...state.profile,
      goals: 'Spring marathon',
      revision: 2,
    });
    const ftpCleared = run(state, [
      { action: 'profile.set', expectedRevision: 1, values: { ftpWatts: null } },
    ]);
    expect(ftpCleared.state.profile).toEqual({ ...state.profile, ftpWatts: null, revision: 2 });
    const tuesdayAdded = run(state, [
      {
        action: 'profile.set',
        expectedRevision: 1,
        values: { weeklyAvailability: { ...week, tuesday: 1800 } },
      },
    ]);
    expect(tuesdayAdded.state.profile).toEqual({
      ...state.profile,
      weeklyAvailability: { ...week, tuesday: 1800 },
      revision: 2,
    });
  });

  it('saves resting and maximum heart rate without changing the other fields', () => {
    const state = workspaceWithSavedProfile();
    const heartRatesSet = run(state, [
      {
        action: 'profile.set',
        expectedRevision: 1,
        values: { restingHeartRateBpm: 47, maxHeartRateBpm: 196 },
      },
    ]);
    expect(heartRatesSet.state.profile).toEqual({
      ...state.profile,
      restingHeartRateBpm: 47,
      maxHeartRateBpm: 196,
      revision: 2,
    });
    const restingCleared = run(heartRatesSet.state, [
      { action: 'profile.set', expectedRevision: 2, values: { restingHeartRateBpm: null } },
    ]);
    expect(restingCleared.state.profile).toEqual({
      ...heartRatesSet.state.profile,
      restingHeartRateBpm: null,
      revision: 3,
    });
  });

  it('rejects a resting heart rate at or above the maximum, also when only one is sent', () => {
    expect(() =>
      run(workspaceWithSavedProfile(), [
        {
          action: 'profile.set',
          expectedRevision: 1,
          values: { restingHeartRateBpm: 120, maxHeartRateBpm: 120 },
        },
      ]),
    ).toThrow(/lower than maximum/);
    const maxSaved = run(workspaceWithSavedProfile(), [
      { action: 'profile.set', expectedRevision: 1, values: { maxHeartRateBpm: 110 } },
    ]).state;
    expect(() =>
      run(maxSaved, [
        { action: 'profile.set', expectedRevision: 2, values: { restingHeartRateBpm: 115 } },
      ]),
    ).toThrow(/lower than maximum/);
    expect(
      run(maxSaved, [
        { action: 'profile.set', expectedRevision: 2, values: { restingHeartRateBpm: 109 } },
      ]).state.profile?.restingHeartRateBpm,
    ).toBe(109);
  });

  describe('with the source of a threshold', () => {
    const tested = { source: 'tested', date: '2026-03-12' } as const;
    const estimate = { source: 'device_estimate', date: null } as const;
    const withSources = () =>
      run(workspaceWithSavedProfile(), [
        {
          action: 'profile.set',
          expectedRevision: 1,
          values: {
            restingHeartRateBpm: 47,
            maxHeartRateBpm: 178,
            thresholdSources: { maxHeartRate: tested, heartRateZones: estimate },
          },
        },
      ]).state;
    const set = (state: WorkspaceState, values: Record<string, unknown>) =>
      run(state, [
        { action: 'profile.set', expectedRevision: state.profile!.revision, values } as never,
      ]).state.profile;

    it('stores the source with the value and keeps it when the value stays', () => {
      const state = withSources();
      expect(state.profile?.thresholdSources).toEqual({
        maxHeartRate: tested,
        heartRateZones: estimate,
      });
      expect(set(state, { goals: 'Spring marathon' })?.thresholdSources).toEqual(
        state.profile?.thresholdSources,
      );
      expect(set(state, { maxHeartRateBpm: 178 })?.thresholdSources).toEqual(
        state.profile?.thresholdSources,
      );
    });

    it('drops the source of a value that changes without its source', () => {
      const state = withSources();
      expect(set(state, { maxHeartRateBpm: 181 })?.thresholdSources).toEqual({
        heartRateZones: estimate,
      });
      expect(
        set(state, { heartRateZones: { cycling: [120, 150], running: [] } })?.thresholdSources,
      ).toEqual({ maxHeartRate: tested });
      expect(set(state, { maxHeartRateBpm: null })?.thresholdSources).toEqual({
        heartRateZones: estimate,
      });
    });

    it('removes the whole object once no value keeps a source', () => {
      const bare = set(withSources(), {
        maxHeartRateBpm: 181,
        heartRateZones: { cycling: [], running: [] },
      });
      expect(bare).not.toHaveProperty('thresholdSources');
    });

    it('uses the sources it is sent with a changed value', () => {
      const profile = set(withSources(), {
        maxHeartRateBpm: 181,
        thresholdSources: { maxHeartRate: { source: 'entered', date: '2026-06-01' } },
      });
      expect(profile?.maxHeartRateBpm).toBe(181);
      expect(profile?.thresholdSources).toEqual({
        maxHeartRate: { source: 'entered', date: '2026-06-01' },
      });
    });

    it('clears the sources when it is sent none', () => {
      expect(set(withSources(), { thresholdSources: {} })).not.toHaveProperty('thresholdSources');
    });

    it('refuses a source for a value that is not set', () => {
      expect(() =>
        set(workspaceWithSavedProfile(), { thresholdSources: { maxHeartRate: tested } }),
      ).toThrow(/only for a value that is set/);
      expect(() =>
        set(workspaceWithSavedProfile(), { thresholdSources: { restingHeartRate: estimate } }),
      ).toThrow(/only for a value that is set/);
      expect(() =>
        set(withSources(), {
          maxHeartRateBpm: null,
          thresholdSources: { maxHeartRate: tested },
        }),
      ).toThrow(/only for a value that is set/);
    });

    it('accepts a source for zones set on one sport only', () => {
      const profile = set(workspaceWithSavedProfile(), {
        heartRateZones: { cycling: [], running: [130, 150] },
        thresholdSources: { heartRateZones: tested },
      });
      expect(profile?.thresholdSources).toEqual({ heartRateZones: tested });
    });
  });

  it('changes nothing for empty values on a saved profile', () => {
    const state = workspaceWithSavedProfile();
    const empty = run(state, [{ action: 'profile.set', expectedRevision: 1, values: {} }]);
    expect(empty.state.profile).toEqual(state.profile);
    expect(empty.changes).toEqual([]);
  });

  it('fills the defaults on a first save', () => {
    expect(
      run(emptyWorkspace(), [{ action: 'profile.set', expectedRevision: null, values: {} }]).state
        .profile,
    ).toEqual({
      id: 'owner',
      revision: 1,
      displayName: 'Athlete',
      units: 'metric',
      timezone: 'Europe/Paris',
      language: 'en',
      goals: '',
      weeklyAvailability: Object.fromEntries(Object.keys(week).map((day) => [day, 0])),
      heartRateZones: { cycling: [], running: [] },
      ftpWatts: null,
    });
  });

  it('rejects a stale revision', () => {
    expect(() =>
      run(workspaceWithSavedProfile(), [
        { action: 'profile.set', expectedRevision: 2, values: { goals: 'Later' } },
      ]),
    ).toThrow(/changed/);
  });

  it.each([
    [{ weeklyAvailability: { monday: 0 } }, /tuesday[\s\S]*expected number, received undefined/],
    [{ heartRateZones: { running: [130] } }, /cycling[\s\S]*expected array, received undefined/],
    [{ revision: 5 }, /Unrecognized key[\s\S]*revision/],
    [{ displayName: null }, /displayName[\s\S]*expected string, received null/],
    [{ restingHeartRateBpm: 24 }, /restingHeartRateBpm[\s\S]*>=25/],
    [{ restingHeartRateBpm: 121 }, /restingHeartRateBpm[\s\S]*<=120/],
    [{ restingHeartRateBpm: 47.5 }, /restingHeartRateBpm[\s\S]*expected int/],
    [{ maxHeartRateBpm: 99 }, /maxHeartRateBpm[\s\S]*>=100/],
    [{ maxHeartRateBpm: 241 }, /maxHeartRateBpm[\s\S]*<=240/],
    [{ maxHeartRateBpm: '196' }, /maxHeartRateBpm[\s\S]*expected number, received string/],
  ])('rejects %j', (values, error) => {
    expect(() =>
      run(workspaceWithSavedProfile(), [
        { action: 'profile.set', expectedRevision: 1, values: values as never },
      ]),
    ).toThrow(error);
  });
});

describe('date and unit arithmetic', () => {
  it('crosses daylight-saving transitions and leap days as floating dates', () => {
    expect(addDays('2026-03-28', 1)).toBe('2026-03-29');
    expect(addDays('2026-10-24', 1)).toBe('2026-10-25');
    expect(addDays('2028-02-28', 1)).toBe('2028-02-29');
    expect(activityLocalDate('2026-10-24T23:30:00Z', 7200)).toBe('2026-10-25');
    expect(activityLocalDate('2026-10-24T01:30:00Z', -18000)).toBe('2026-10-23');
  });
  it('converts displayed distance only at the boundary', () => {
    expect(distanceToMeters(1, 'imperial')).toBe(1609.344);
    expect(distanceFromMeters(distanceToMeters(42.195, 'metric'), 'metric')).toBeCloseTo(42.195);
    expect(distanceFromMeters(distanceToMeters(26.2, 'imperial'), 'imperial')).toBeCloseTo(26.2);
  });
});
