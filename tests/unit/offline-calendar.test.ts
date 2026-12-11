import { describe, expect, it } from 'vitest';
import { workoutSchema } from '@athlete-panel/contracts';
import {
  offlineRange,
  offlineSnapshot,
  restrictSavedLinks,
} from '../../plugins/calendar/offline/snapshot';
import { calendarFixture, calendarId } from '../fixtures/calendar';

describe('automatic offline calendar', () => {
  it.each([
    [false, undefined, true],
    [false, true, true],
    [false, false, false],
    [true, false, true],
  ] as const)(
    'uses the live (%s) and saved (%s) demo flags to restrict links (%s)',
    (live, saved, restricted) => {
      expect(restrictSavedLinks(live, saved)).toBe(restricted);
    },
  );

  it('anchors 35 floating dates to the athlete timezone and preferred or locale week start', () => {
    const profile = calendarFixture().profile!;
    const now = new Date('2026-03-30T00:30:00Z');
    expect(offlineRange(profile, now, 'en-US')).toEqual({ from: '2026-03-16', to: '2026-04-19' });
    profile.timezone = 'America/Los_Angeles';
    expect(offlineRange(profile, now, 'en-US')).toEqual({ from: '2026-03-09', to: '2026-04-12' });
    profile.weekStartsOnPreference = 'auto';
    expect(offlineRange(profile, now, 'en-US')).toEqual({ from: '2026-03-15', to: '2026-04-18' });
  });

  it('keeps both edge dates, plan prescriptions and status, excluding unrelated private records', () => {
    const data = calendarFixture();
    const base = data.workouts[0]!;
    const now = new Date('2030-01-09T12:00:00Z');
    const { from, to } = offlineRange(data.profile, now, 'en-GB');
    for (const [i, date] of ['2029-12-23', from, to, '2030-01-28'].entries()) {
      data.workouts.push(
        workoutSchema.parse({
          ...base,
          id: calendarId(90 + i),
          title: date,
          schedule: { kind: 'independent', date },
          completion: null,
        }),
      );
    }
    base.notes = 'Follow the interval targets.';
    base.completion!.notes = 'PRIVATE COMPLETION NOTE';
    const saved = offlineSnapshot(data, now, 'en-GB', now.getTime() + 1000, false);
    expect(saved.workouts.map((w) => w.title)).toEqual([from, base.title, to]);
    expect(saved.workouts[1]).toMatchObject({
      id: base.id,
      sportKey: base.sport,
      date: '2030-01-07',
      notes: base.notes,
      status: 'completed',
    });
    for (const excluded of [
      'PRIVATE COMPLETION NOTE',
      'Alex Morgan',
      'synthetic-account',
      'activityId',
      'revision',
      'Winter base',
    ]) {
      expect(JSON.stringify(saved)).not.toContain(excluded);
    }
    data.plans[0]!.startDate = null;
    expect(offlineSnapshot(data, now, 'en-GB', now.getTime() + 1000, false).workouts).toHaveLength(
      2,
    );
  });
});
