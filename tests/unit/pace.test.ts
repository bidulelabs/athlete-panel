import { describe, expect, it } from 'vitest';
import { formatPace, secondsPerKilometerFromPace } from '../../plugins/training/pace';

describe('pace shown as minutes and seconds', () => {
  it('shows seconds per kilometer per kilometer or per mile', () => {
    expect(formatPace(330, 'metric')).toBe('5:30');
    expect(formatPace(300, 'imperial')).toBe('8:03');
    expect(formatPace(59.6, 'metric')).toBe('1:00');
    expect(formatPace(NaN, 'metric')).toBe('');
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
