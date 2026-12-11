import { describe, expect, it } from 'vitest';
import {
  formatPace,
  paceKeepingOrder,
  secondsPerKilometerFromPace,
} from '../../plugins/training/pace';

describe('pace shown as minutes and seconds', () => {
  it('shows seconds per kilometer per kilometer or per mile', () => {
    expect(formatPace(330, 'metric')).toBe('5:30');
    expect(formatPace(300, 'imperial')).toBe('8:03');
    expect(formatPace(59.6, 'metric')).toBe('1:00');
    expect(formatPace(NaN, 'metric')).toBe('');
  });

  it('shows tenths of a second on request', () => {
    expect(formatPace(298, 'imperial', true)).toBe('7:59.6');
    expect(formatPace(480 / 1.609344, 'imperial', true)).toBe('8:00.0');
    expect(formatPace(59.99, 'metric', true)).toBe('1:00.0');
  });
});

describe('pace typed as minutes and seconds', () => {
  it('stores seconds per kilometer, unrounded for a mile pace', () => {
    expect(secondsPerKilometerFromPace('5:30', 'metric')).toBe(330);
    expect(secondsPerKilometerFromPace('8:00', 'imperial')).toBe(480 / 1.609344);
    expect(formatPace(secondsPerKilometerFromPace('8:00', 'imperial')!, 'imperial')).toBe('8:00');
  });

  it.each(['', ' ', '4:60', '4:5', '4:123', '0:00', '00:00', '4', '4:', ':30', '-4:30', '4.30'])(
    'refuses %j',
    (text) => {
      expect(secondsPerKilometerFromPace(text, 'metric')).toBeNull();
      expect(secondsPerKilometerFromPace(text, 'imperial')).toBeNull();
    },
  );

  it.each([
    'five thirty',
    '5:3o',
    '٥:٣٠',
    '5:30 ',
    '5:30\n',
    `${'9'.repeat(5000)}:30`,
    '1:'.repeat(2000),
  ])('refuses text that is not a pace: %#', (text) => {
    expect(secondsPerKilometerFromPace(text, 'metric')).toBeNull();
  });

  it('accepts the shortest and the longest pace', () => {
    expect(secondsPerKilometerFromPace('0:01', 'metric')).toBe(1);
    expect(secondsPerKilometerFromPace('999:59', 'metric')).toBe(59999);
  });
});

describe('minimum and maximum that look equal', () => {
  const maximum = 300;
  const shownAsMaximum = secondsPerKilometerFromPace('8:03', 'imperial')!;

  it('keeps the minimum no higher than a maximum that shows the same pace', () => {
    expect(shownAsMaximum).toBeGreaterThan(maximum);
    expect(paceKeepingOrder('min', shownAsMaximum, maximum, 'imperial')).toBe(maximum);
  });

  it('keeps the maximum no lower than a minimum that shows the same pace', () => {
    const minimum = 300.2;
    const typed = secondsPerKilometerFromPace('8:03', 'imperial')!;
    expect(typed).toBeLessThan(minimum);
    expect(paceKeepingOrder('max', typed, minimum, 'imperial')).toBe(minimum);
  });

  it('leaves bounds that show different paces, or are in order, as typed', () => {
    const faster = secondsPerKilometerFromPace('7:00', 'imperial')!;
    const slower = secondsPerKilometerFromPace('9:00', 'imperial')!;
    expect(paceKeepingOrder('min', slower, maximum, 'imperial')).toBe(slower);
    expect(paceKeepingOrder('max', faster, maximum, 'imperial')).toBe(faster);
    expect(paceKeepingOrder('min', 299, maximum, 'imperial')).toBe(299);
    expect(paceKeepingOrder('min', 299, NaN, 'imperial')).toBe(299);
  });
});
