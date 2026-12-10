import { describe, expect, it } from 'vitest';
import { weatherSourceText } from '../../plugins/race-analysis/weather-source';

const read = (readAt: string) => ({ name: 'Open-Meteo', readAt });

describe('weather source text', () => {
  it.each([
    ['2027-08-18T07:30:00Z', 'Weather from Open-Meteo, read 11 days before the race.'],
    ['2027-08-28T22:00:00Z', 'Weather from Open-Meteo, read 1 day before the race.'],
    ['2027-08-29T06:00:00Z', 'Weather from Open-Meteo, read on race day.'],
    ['2027-08-30T06:00:00Z', 'Weather from Open-Meteo, read 1 day after the race.'],
    ['2027-09-05T06:00:00Z', 'Weather from Open-Meteo, read 7 days after the race.'],
  ])('says when %s was against a race on 2027-08-29', (readAt, text) => {
    expect(weatherSourceText(read(readAt), '2027-08-29')).toBe(text);
  });

  it('counts the day in UTC when the time carries an offset', () => {
    expect(weatherSourceText(read('2027-08-28T23:30:00-05:00'), '2027-08-29')).toBe(
      'Weather from Open-Meteo, read on race day.',
    );
  });
});
