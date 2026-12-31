import { workoutMatchTargets } from '../../plugins/training/workout-link-review';
import { describe, expect, it } from 'vitest';
import {
  garminMatchTime,
  reviewGarminMatches,
  chooseGarminMatch,
  type GarminMatchChoice,
} from '../../plugins/training/garmin-matches';
import { applyCommands } from '../../plugins/training/engine';
import { weeklySummary } from '../../plugins/training/summary';
import { historyId } from '../fixtures/historical';
import { garminMatchFixture, matchWeek, running } from '../fixtures/garmin-matches';

function fixture() {
  const f = garminMatchFixture();
  const targets = [
    f.target(f.easy),
    { ...f.target(f.steady), finalSport: running },
    f.target(f.jog),
  ];
  const review = (choices: GarminMatchChoice[] = []) =>
    reviewGarminMatches(f.evidence, targets, choices);
  const [monday, thursday] = review().rows;
  const one = chooseGarminMatch(monday, monday.candidates[0]);
  const two = chooseGarminMatch(thursday, thursday.candidates[0]);
  return { ...f, targets, review, monday, thursday, one, two };
}

describe('Garmin recording choices for ordinary workouts', () => {
  it('keeps choices local, exposes only comparison facts and requires a decision for each open match', () => {
    const { review, state, monday, thursday, one, two } = fixture();
    const before = structuredClone(state);
    expect(monday.candidates).toHaveLength(1);
    expect(thursday.manual).toMatchObject({
      status: 'partial',
      reason: 'Shortened for a meeting',
      rpe: 4,
      durationSeconds: 2400,
    });
    expect(thursday.planned).toMatchObject({
      durationSeconds: 3600,
      sportSubgroup: 'trail_running',
    });
    expect(
      thursday.candidates.map((c) => [
        c.title,
        c.durationDifferenceSeconds,
        c.distanceDifferenceMeters,
        c.elevationMeters,
      ]),
    ).toEqual([
      ['River path', 120, 300, 28],
      ['Town loop', 60, 100, 0],
    ]);
    expect(JSON.stringify(thursday)).not.toMatch(
      /synthetic-run|notes|feedback|HeartRate|externalId/,
    );
    expect(review([one]).decisions).toBeNull();
    const selected = review([two, one]);
    expect(selected.decisions).toEqual([one, two]);
    expect(selected.rows[1].selected).toMatchObject({ title: 'River path', durationSeconds: 2520 });
    expect(two).toMatchObject({ expectedRevision: 3, activityRevision: 2, finalSport: running });
    const skip = chooseGarminMatch(thursday, null);
    expect(review([one, skip]).decisions).toEqual([one, skip]);
    expect(review([one, skip]).rows[1].status).toBe('skipped');
    expect(state).toEqual(before);
  });

  it('offers same-sport recordings without a correction but binds choices to the exact reviewed workout', () => {
    const { target, steady, evidence, two, thursday } = fixture();
    const before = reviewGarminMatches(evidence, [target(steady)], []);
    expect(before.rows[0].candidates.map((c) => c.exclusion)).toEqual([null, null]);
    const picked = chooseGarminMatch(before.rows[0], before.rows[0].candidates[0]);
    expect(reviewGarminMatches(evidence, [target(steady)], [picked]).decisions).toEqual([picked]);
    expect(thursday.candidates.every((c) => !c.exclusion)).toBe(true);
    expect(thursday.selected).toBeNull();
    expect(reviewGarminMatches(evidence, [target(steady)], [two]).stale).toBe(true);
  });

  it('uses the performed day, respects both date bounds and excludes other providers, unresolved and future records', () => {
    const { steady, evidence, river, town, review } = fixture();
    steady.schedule = { kind: 'independent', date: '2026-10-06' };
    river.provider = 'apple-health';
    town.sportResolution = 'unresolved';
    expect(review().rows[1]).toMatchObject({
      plannedDate: '2026-10-06',
      date: '2026-10-08',
      candidates: [],
      status: 'excluded',
    });
    for (const scope of [{ from: '2026-10-07' }, { to: '2026-10-07' }, { today: '2026-10-07' }]) {
      const scoped = reviewGarminMatches(
        { ...evidence, ...scope },
        [{ workoutId: steady.id, expectedRevision: steady.revision }],
        [],
      );
      expect(scoped).toEqual({ rows: [], stale: true, decisions: null });
    }
  });

  it('keeps unscheduled, skipped and already linked targets out of review', () => {
    const { target, steady, easy, linked, evidence } = fixture();
    easy.completion!.status = 'skipped';
    steady.schedule = { kind: 'plan', planId: historyId(55999), day: 1 };
    expect(
      reviewGarminMatches(evidence, [target(steady), target(easy), target(linked)], []),
    ).toEqual({
      rows: [],
      stale: true,
      decisions: null,
    });
  });
});

describe('Local decisions and changed evidence', () => {
  it('blocks existing and off-screen claims without naming the other workout', () => {
    const { evidence, review, canal, one } = fixture();
    const conflict = review().rows[2];
    expect(conflict).toMatchObject({
      status: 'excluded',
      candidates: [{ exclusion: 'linked', elevationMeters: null }],
    });
    expect(JSON.stringify(conflict)).not.toContain('Saturday 5K');
    evidence.occupiedActivityIds = new Set([canal.id]);
    expect(review([one])).toMatchObject({ stale: true, decisions: null });
    expect(review().rows[0].candidates[0].exclusion).toBe('linked');
  });

  it('blocks two claims symmetrically and releases a local claim on skip', () => {
    const { review, jog, steady, two } = fixture();
    jog.schedule = steady.schedule;
    const third = review().rows[2];
    const duplicate = chooseGarminMatch(third, third.candidates[0]);
    const result = review([duplicate, two]);
    expect(result.stale).toBe(true);
    expect(result.decisions).toBeNull();
    expect(result.rows.slice(1).map((row) => row.candidates[0].exclusion)).toEqual([
      'claimed',
      'claimed',
    ]);
    expect(review([chooseGarminMatch(third, null), two]).rows[1].status).toBe('selected');
    expect(review([two, two]).decisions).toBeNull();
  });

  it.each(['workout', 'recording', 'removed', 'replaced'] as const)(
    'rejects a stale %s without returning the other choice as a batch',
    (kind) => {
      const { evidence, review, steady, river, two, one } = fixture();
      if (kind === 'workout') steady.revision++;
      if (kind === 'recording') river.revision++;
      if (kind === 'removed')
        evidence.activities = evidence.activities.filter((r) => r.id !== river.id);
      if (kind === 'replaced') river.id = historyId(55999);
      expect(review([one, two])).toMatchObject({ stale: true, decisions: null });
    },
  );

  it('rejects invalid final sport input and a choice for a removed target', () => {
    const { evidence, targets, two } = fixture();
    const wrong = { ...targets[0], finalSport: { sport: 'running', sportSubgroup: 'road_biking' } };
    expect(reviewGarminMatches(evidence, [wrong], [])).toEqual({
      rows: [],
      stale: true,
      decisions: null,
    });
    expect(reviewGarminMatches(evidence, [targets[0]], [two])).toMatchObject({
      stale: true,
      decisions: null,
    });
  });
});

describe('Recording measurements and weekly totals', () => {
  it('leaves unlogged workouts pending and counts the existing activity once for a local choice', () => {
    const { state, easy, one, review } = fixture();
    easy.completion = null;
    const week = weeklySummary(state, matchWeek);
    expect(review().rows[0]).toMatchObject({ status: 'choose', selected: null, manual: null });
    const { rows } = review([one]);
    expect(rows[0].status).toBe('selected');
    expect(garminMatchTime(week, rows).after).toEqual(week.actual.durationSeconds);
    expect(easy.completion).toBeNull();
  });

  it('removes just the two overlapping manual entries and leaves the plan and all four recordings intact', () => {
    const { state, review, one, two } = fixture();
    const week = weeklySummary(state, matchWeek);
    expect(garminMatchTime(week, review([one, two]).rows)).toMatchObject({
      planned: { value: 165 * 60 },
      before: { value: 244 * 60, knownCount: 6 },
      after: { value: 159 * 60, knownCount: 4 },
    });
  });

  it('does not turn a missing manual or imported measurement into a zero', () => {
    const { state, steady, river, review, two } = fixture();
    steady.completion!.distanceMeters = null;
    river.durationSeconds = null;
    river.distanceMeters = 0;
    expect(review().rows[1].candidates[0]).toMatchObject({
      durationSeconds: null,
      distanceMeters: 0,
      distanceDifferenceMeters: null,
      durationDifferenceSeconds: null,
    });
    const time = garminMatchTime(weeklySummary(state, matchWeek), review([two]).rows);
    expect(time.after).toEqual({ value: 162 * 60, knownCount: 4, missingCount: 1 });
  });

  it('uses the existing in-memory Training result as the weekly time and preservation reference', () => {
    const { state, steady, river, town, thursday, review, two } = fixture();
    const before = structuredClone(state);
    // Simulate the final sport supplied by #558 only in this test copy.
    const final = structuredClone(state);
    Object.assign(
      final.workouts.find((w) => w.id === steady.id)!,
      thursday.finalSport,
    );
    const linked = applyCommands(
      final,
      [
        {
          action: 'workout.link',
          id: steady.id,
          expectedRevision: steady.revision,
          activityId: river.id,
        },
      ],
      { actor: 'owner' },
    ).state;
    const prior = weeklySummary(state, matchWeek);
    const after = weeklySummary(linked, matchWeek);
    expect(garminMatchTime(prior, review([two]).rows)).toEqual({
      planned: prior.planned.durationSeconds,
      before: prior.actual.durationSeconds,
      after: after.actual.durationSeconds,
    });
    expect(after.planned).toEqual(prior.planned);
    expect(after.actual.durationSeconds.value).toBe(prior.actual.durationSeconds.value! - 2400);
    expect(after.recordedSessions.filter((r) => r.id === river.id)).toHaveLength(1);
    expect(after.recordedSessions.some((r) => r.id === town.id)).toBe(true);
    expect(linked.workouts.find((w) => w.id === steady.id)?.completion).toMatchObject({
      durationSeconds: 2520,
      status: 'partial',
      reason: steady.completion!.reason,
      rpe: 4,
      notes: steady.completion!.notes,
      feedback: steady.completion!.feedback,
    });
    expect(linked.activities).toEqual(before.activities);
    expect(state).toEqual(before);
  });
});

it('checks an independently authorized correction against the same starting revision and selected Garmin activity', () => {
  const { state, steady, river, review, one, two, evidence, target } = fixture();
  const request = { ...target(steady), expectedActivityRevision: null };
  const correction = {
    action: 'workout.correctSport' as const,
    id: steady.id,
    expectedRevision: steady.revision,
    expectedActivityRevision: null,
    values: running,
  };
  const [checked] = workoutMatchTargets(state, [request], [correction]);
  expect(reviewGarminMatches(evidence, [checked], [two]).decisions).toEqual([two]);
  expect(reviewGarminMatches(evidence, [target(steady)], [two]).stale).toBe(true);
  expect(() =>
    workoutMatchTargets(state, [request], [{ ...correction, expectedRevision: 4 }]),
  ).toThrow();
  expect(() =>
    workoutMatchTargets(state, [request], [{ ...correction, expectedActivityRevision: 2 }]),
  ).toThrow();
  expect(review([one, two]).decisions).toHaveLength(2);
  const link = {
    action: 'workout.link' as const,
    id: steady.id,
    expectedRevision: steady.revision,
    activityId: river.id,
  };
  for (const commands of [
    [correction, link],
    [link, correction],
  ]) {
    const saved = applyCommands(state, commands, { actor: 'owner' });
    expect(saved.changes).toHaveLength(1);
    expect(saved.state.workouts.find((w) => w.id === steady.id)).toMatchObject({
      ...running,
      revision: steady.revision + 1,
      completion: {
        status: 'partial',
        reason: 'Shortened for a meeting',
        activityId: river.id,
        durationSeconds: 2520,
      },
    });
  }
});
