import { monthWeeks, moveDays, moveMonth } from '../../plugins/calendar/month-dates';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { profileSchema, profileValuesSchema } from '@athlete-panel/contracts';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  calendarReviewFromSearch,
  useCalendarOpening,
} from '../../packages/ui/src/hooks/use-calendar-opening';
import {
  addDays,
  calendarDateFromSearch,
  localDate,
  orderedWeekdays,
  resolveWeekStartsOn,
  startOfWeek,
} from '../../packages/ui/src/calendar-dates';

afterEach(() => vi.restoreAllMocks());

describe('calendar date links', () => {
  it.each<[string, string | undefined]>([
    ['', undefined],
    ['?workout=only', undefined],
    ['?date=', undefined],
    ['?date=tomorrow', undefined],
    ['?date=2026-02-29', undefined],
    ['?date=0001-01-06', undefined],
    ['?date=9999-12-12', undefined],
    ['?date=0001-01-07', '0001-01-07'],
    ['?date=9999-12-11', '9999-12-11'],
    ['?other=value&date=2028-02-29', '2028-02-29'],
  ])('reads the supported date from %j', (search, expected) => {
    expect(calendarDateFromSearch(search)).toBe(expected);
  });
});

describe('opening a calendar review', () => {
  const id = '11111111-1111-4111-8111-111111111111';
  const link = '?date=2026-12-07&workout=' + id;

  afterEach(() => vi.unstubAllGlobals());

  it.each<[string, string | null]>([
    ['', null],
    ['?workout=', null],
    ['?workout=invalid', null],
    ['?workout=' + id, id],
  ])('reads the workout ID from %j', (search, expected) => {
    expect(calendarReviewFromSearch(search)).toEqual({ date: undefined, workoutId: expected });
  });

  it.each<[unknown, string | undefined, string | null]>([
    [undefined, '2026-12-07', id],
    [null, '2026-12-07', id],
    [{ date: '2026-12-08' }, '2026-12-07', id],
    ['date=2026-12-08', '2026-12-08', null],
    ['workout=' + id, undefined, id],
    ['', undefined, null],
  ])('uses the saved review when it is a string (%j)', (saved, date, workoutId) => {
    vi.stubGlobal('window', {});
    vi.stubGlobal('location', new URL(link, 'https://example.test/calendar'));
    vi.stubGlobal('history', { state: { savedCalendarReview: saved } });
    function Opening() {
      const review = useCalendarOpening();
      return [review.date, review.workoutId].join('/');
    }
    expect(renderToStaticMarkup(createElement(Opening))).toBe([date, workoutId].join('/'));
  });
});

describe('calendar week preferences', () => {
  it('loads older profiles as Automatic and validates explicit choices', () => {
    const older = profileSchema.parse({ id: 'owner', revision: 1 });
    expect(older).not.toHaveProperty('weekStartsOnPreference');
    expect(resolveWeekStartsOn(older.weekStartsOnPreference, 'en-US')).toBe(0);
    for (const preference of ['auto', 'sunday', 'monday'])
      expect(
        profileValuesSchema.parse({ weekStartsOnPreference: preference }).weekStartsOnPreference,
      ).toBe(preference);
    for (const preference of ['saturday', 0, null])
      expect(profileValuesSchema.safeParse({ weekStartsOnPreference: preference }).success).toBe(
        false,
      );
  });

  it('resolves browser regions and gives explicit choices priority', () => {
    expect(resolveWeekStartsOn('auto', 'en-US')).toBe(0);
    expect(resolveWeekStartsOn('auto', 'fr-FR')).toBe(1);
    expect(resolveWeekStartsOn('auto', 'en-GB')).toBe(1);
    expect(resolveWeekStartsOn('monday', 'en-US')).toBe(1);
    expect(resolveWeekStartsOn('sunday', 'fr-FR')).toBe(0);
    expect(resolveWeekStartsOn('auto', 'invalid_locale_123')).toBe(1);
    expect(resolveWeekStartsOn()).toBe(1);
  });

  it('supports both week-info API shapes and the legacy US fallback', () => {
    vi.spyOn(Intl, 'Locale').mockImplementation(function () {
      return { getWeekInfo: () => ({ firstDay: 7 }), region: 'CA' } as unknown as Intl.Locale;
    } as never);
    expect(resolveWeekStartsOn('auto', 'en-CA')).toBe(0);
    vi.mocked(Intl.Locale).mockImplementation(function () {
      return { weekInfo: { firstDay: 7 } } as unknown as Intl.Locale;
    } as never);
    expect(resolveWeekStartsOn('auto', 'en-CA')).toBe(0);
    vi.mocked(Intl.Locale).mockImplementation(function () {
      return { region: 'US' } as Intl.Locale;
    } as never);
    expect(resolveWeekStartsOn('auto', 'en-US')).toBe(0);
    vi.mocked(Intl.Locale).mockImplementation(function () {
      throw new Error('Unavailable');
    } as never);
    expect(resolveWeekStartsOn('auto', 'en_US')).toBe(0);
    expect(resolveWeekStartsOn('auto', 'fr-FR')).toBe(1);
  });

  it('orders complete weeks and handles Sunday, leap day and year boundaries', () => {
    expect(orderedWeekdays(0)).toEqual([
      'sunday',
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
    ]);
    expect(orderedWeekdays(1)).toEqual([
      'monday',
      'tuesday',
      'wednesday',
      'thursday',
      'friday',
      'saturday',
      'sunday',
    ]);
    expect(startOfWeek('2030-01-06', 0)).toBe('2030-01-06');
    expect(startOfWeek('2030-01-06', 1)).toBe('2029-12-31');
    expect(startOfWeek('2028-02-29', 0)).toBe('2028-02-27');
    expect(startOfWeek('2028-02-29', 1)).toBe('2028-02-28');
    expect(() => startOfWeek('2026-02-29', 0)).toThrow();
  });

  it('keeps seven floating days across both DST transitions', () => {
    for (const date of ['2026-03-29', '2026-10-25']) {
      expect(startOfWeek(date, 0)).toBe(date);
      expect(startOfWeek(date, 1)).toBe(addDays(date, -6));
      expect(startOfWeek(addDays(date, 7), 0)).toBe(addDays(date, 7));
    }
  });

  it('uses the athlete timezone for Today at the Saturday/Sunday boundary', () => {
    const instant = new Date('2026-10-25T00:30:00Z');
    expect(localDate(instant, 'America/Los_Angeles')).toBe('2026-10-24');
    expect(localDate(instant, 'Europe/Paris')).toBe('2026-10-25');
    expect(startOfWeek(localDate(instant, 'America/Los_Angeles'), 0)).toBe('2026-10-18');
    expect(startOfWeek(localDate(instant, 'Europe/Paris'), 0)).toBe('2026-10-25');
  });
});

describe('the calendar month picker', () => {
  it('selects the closest available day across leap years and the supported limits', () => {
    expect(moveMonth('2028-02-29', 2029, 1)).toBe('2029-02-28');
    expect(moveMonth('2030-01-31', 2030, 1)).toBe('2030-02-28');
    expect(moveMonth('0099-12-31', 99, 12)).toBe('0100-01-31');
    expect(moveDays('0001-01-07', -7)).toBe('0001-01-07');
    expect(moveMonth('9999-12-11', 9999, 12)).toBe('9999-12-11');
    expect(moveDays(startOfWeek('0001-01-07', 1), 0)).toBe('0001-01-07');
    const lastVisibleWeek = addDays(startOfWeek('9999-12-11', 1), 14);
    expect(moveDays(lastVisibleWeek, 0)).toBe('9999-12-11');
  });

  it('aligns complete weeks to the preference and disables unsupported endpoints', () => {
    expect(monthWeeks('2026-11-30', 1)[0]![0]!.date).toBe('2026-10-26');
    expect(monthWeeks('2026-11-30', 0)[0]![0]!.date).toBe('2026-11-01');
    expect(
      monthWeeks('2028-02-29', 1)
        .flat()
        .find((day) => day.date === '2028-02-29'),
    ).toMatchObject({ outside: false, selectableDate: '2028-02-29' });
    const earliest = monthWeeks('0001-01-07', 0).flat();
    expect(earliest[0]).toMatchObject({ date: null, selectableDate: null });
    expect(earliest.find((day) => day.date === '0001-01-06')?.selectableDate).toBeNull();
    expect(earliest.find((day) => day.date === '0001-01-07')?.selectableDate).toBe('0001-01-07');
    const latest = monthWeeks('9999-12-11', 1).flat();
    expect(latest.find((day) => day.date === '9999-12-12')?.selectableDate).toBeNull();
    expect(latest.at(-1)).toMatchObject({ date: null, selectableDate: null });
  });

  it('can confirm a short year by choosing a day, including adjacent months and leap days', () => {
    const january = monthWeeks('2030-01-09', 1, 42 - 2030).flat();
    expect(january[0]).toMatchObject({ date: '2029-12-31', selectableDate: '0041-12-31' });
    expect(january.find((day) => day.date === '2030-01-15')?.selectableDate).toBe('0042-01-15');
    const february = monthWeeks('2028-02-01', 1, 42 - 2028).flat();
    expect(february.find((day) => day.date === '2028-02-29')?.selectableDate).toBeNull();
    const firstYear = monthWeeks('2030-01-09', 1, 1 - 2030).flat();
    expect(firstYear.find((day) => day.date === '2030-01-06')?.selectableDate).toBeNull();
    const secondYear = monthWeeks('0001-01-07', 1, 1).flat();
    expect(secondYear.find((day) => day.date === '0001-01-01')?.selectableDate).toBe('0002-01-01');
  });
});
