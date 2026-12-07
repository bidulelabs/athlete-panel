import { describe, expect, it } from 'vitest';
import type { RacePoint } from '@athlete-panel/contracts';
import { courseProfile } from '../../plugins/race-analysis/course-profile';

const point = (distanceMeters: number, values: Partial<RacePoint> = {}): RacePoint => ({
  distanceMeters,
  latitude: 45,
  longitude: 6,
  elevationMeters: 1000,
  slopePercent: 0,
  segment: 0,
  ...values,
});
const ramp = (count: number, stepMeters: number, values: (index: number) => Partial<RacePoint>) =>
  Array.from({ length: count }, (_, index) => point(index * stepMeters, values(index)));
const profileOf = (
  points: RacePoint[],
  options: Partial<Parameters<typeof courseProfile>[0]> = {},
) =>
  courseProfile({
    points,
    totalMeters: points.at(-1)?.distanceMeters ?? 0,
    ascentMeters: 800,
    stations: [],
    units: 'metric',
    ...options,
  });

describe('course profile', () => {
  const climb = ramp(101, 100, (index) => ({ elevationMeters: 1000 + index * 8, slopePercent: 8 }));

  it('summarises the distance and the ascent, and describes the stations for a screen reader', () => {
    const profile = profileOf(climb, {
      stations: [
        { label: '1', distanceMeters: 4000 },
        { label: '2', distanceMeters: 7000 },
      ],
    })!;
    expect(profile.summary).toBe('10.0 km · 800 m up');
    expect(profile.description).toBe(
      'Course profile, 10.0 km · 800 m up. Aid stations at 4.0 km, 7.0 km.',
    );
  });

  it('leaves the ascent out when the course has none and says there are no stations', () => {
    const profile = profileOf(climb, { ascentMeters: null })!;
    expect(profile.summary).toBe('10.0 km');
    expect(profile.description).toBe('Course profile, 10.0 km. Aid stations at none.');
  });

  it('puts the start, the stations and the finish on the course line, lowest height at the bottom', () => {
    const profile = profileOf(climb, { stations: [{ label: '1', distanceMeters: 5000 }] })!;
    expect(profile.pins).toEqual([
      { label: 'S', leftPercent: 0, topPercent: 100, filled: true },
      { label: '1', leftPercent: 50, topPercent: 50, filled: false },
      { label: 'F', leftPercent: 100, topPercent: 0, filled: true },
    ]);
  });

  it('puts a station between two measured points on the line', () => {
    const profile = profileOf(climb, { stations: [{ label: '1', distanceMeters: 5050 }] })!;
    expect(profile.pins[1]).toEqual({
      label: '1',
      leftPercent: 50.5,
      topPercent: 49.5,
      filled: false,
    });
  });

  it('keeps the distance of a station inside an elevation gap and gives it no height', () => {
    const gap = ramp(11, 100, (index) => ({
      elevationMeters: index >= 4 && index <= 6 ? null : 1000 + index * 10,
    }));
    const profile = profileOf(gap, {
      stations: [
        { label: '1', distanceMeters: 350 },
        { label: '2', distanceMeters: 500 },
        { label: '3', distanceMeters: 800 },
      ],
    })!;
    expect(
      profile.pins.map((pin) => [pin.label, pin.leftPercent, pin.topPercent === null]),
    ).toEqual([
      ['S', 0, false],
      ['1', 35, true],
      ['2', 50, true],
      ['3', 80, false],
      ['F', 100, false],
    ]);
  });

  it('gives a station no height where the course changes segment', () => {
    const split = ramp(11, 100, (index) => ({
      elevationMeters: 1000 + index * 10,
      segment: index < 5 ? 0 : 1,
    }));
    const profile = profileOf(split, { stations: [{ label: '1', distanceMeters: 450 }] })!;
    expect(profile.pins[1]).toEqual({
      label: '1',
      leftPercent: 45,
      topPercent: null,
      filled: false,
    });
  });

  it('gives the start no height when the course starts without elevation', () => {
    const late = ramp(11, 100, (index) => ({
      elevationMeters: index < 3 ? null : 1000 + index * 10,
    }));
    const profile = profileOf(late)!;
    expect(profile.pins.map((pin) => pin.topPercent === null)).toEqual([true, false]);
  });

  it('leaves out a station beyond the end of the course', () => {
    const profile = profileOf(climb, { stations: [{ label: '1', distanceMeters: 90000 }] })!;
    expect(profile.pins.map((pin) => pin.label)).toEqual(['S', 'F']);
  });

  it('labels the heights every 200 m on a small range and the distance every 2 km', () => {
    const profile = profileOf(climb)!;
    expect(profile.elevationTicks.map((tick) => tick.label)).toEqual([
      '1,200 m',
      '1,400 m',
      '1,600 m',
    ]);
    expect(profile.distanceTicks.map((tick) => tick.label)).toEqual([
      '0 km',
      '2 km',
      '4 km',
      '6 km',
      '8 km',
      '10 km',
    ]);
  });

  it('labels the heights every 500 m and the distance every 10 km on a mountain race', () => {
    const profile = profileOf(
      ramp(421, 100, (index) => ({ elevationMeters: 500 + index * 5 })),
      { ascentMeters: 2100 },
    )!;
    expect(profile.elevationTicks.map((tick) => tick.label)).toEqual([
      '1,000 m',
      '1,500 m',
      '2,000 m',
      '2,500 m',
    ]);
    expect(profile.distanceTicks.map((tick) => tick.label)).toEqual([
      '0 km',
      '10 km',
      '20 km',
      '30 km',
      '40 km',
    ]);
  });

  it('writes heights in feet and distances in miles for imperial units', () => {
    const profile = profileOf(climb, { units: 'imperial', ascentMeters: 800 })!;
    expect(profile.summary).toBe('6.2 mi · 2,625 ft up');
    expect(profile.elevationTicks.every((tick) => tick.label.endsWith(' ft'))).toBe(true);
    expect(profile.distanceTicks.every((tick) => tick.label.endsWith(' mi'))).toBe(true);
  });

  it('merges neighbouring stretches of the same slope into one band and splits where it changes', () => {
    const points = ramp(101, 100, (index) =>
      index < 48 ? { slopePercent: 12 } : index < 72 ? { slopePercent: 1 } : { slopePercent: -5 },
    );
    expect(profileOf(points)!.slopeBands).toEqual([
      { leftPercent: 0, widthPercent: 48, band: 'up-steep' },
      { leftPercent: 48, widthPercent: 24, band: 'flat' },
      { leftPercent: 72, widthPercent: 28, band: 'down' },
    ]);
  });

  it('draws no band where the course has no slope and does not bridge the gap', () => {
    const points = ramp(101, 100, (index) =>
      index >= 40 && index < 60 ? { slopePercent: null } : { slopePercent: 5 },
    );
    expect(profileOf(points)!.slopeBands).toEqual([
      { leftPercent: 0, widthPercent: 40, band: 'up' },
      { leftPercent: 60, widthPercent: 40, band: 'up' },
    ]);
  });

  it('lifts the pen where the height is unknown and between two segments', () => {
    const points = ramp(101, 100, (index) => ({
      elevationMeters: index >= 40 && index < 60 ? null : 1000 + index,
      segment: index < 80 ? 0 : 1,
    }));
    const profile = profileOf(points)!;
    expect(profile.linePath.match(/M/g)).toHaveLength(3);
    expect(profile.areaPath.match(/Z/g)).toHaveLength(3);
    expect(profile.linePath).not.toMatch(/L(4[0-9]|5[0-9]) /);
  });

  it('draws nothing for a stretch of one point', () => {
    const points = ramp(5, 100, (index) => ({
      elevationMeters: index === 2 ? 1010 : null,
      segment: 0,
    }));
    expect(profileOf([...points, point(500, { elevationMeters: 1020 })])).toBeNull();
  });

  it('gives no profile with fewer than two heights or an empty course', () => {
    expect(profileOf([point(0)])).toBeNull();
    expect(profileOf(ramp(10, 100, () => ({ elevationMeters: null })))).toBeNull();
    expect(profileOf([], { totalMeters: 0 })).toBeNull();
    expect(profileOf(climb, { totalMeters: 0 })).toBeNull();
  });

  it('keeps a flat course on screen', () => {
    const profile = profileOf(ramp(11, 100, () => ({ elevationMeters: 1000 })))!;
    expect(profile.linePath).toMatch(/^M0 100 /);
    expect(profile.pins.every((pin) => pin.topPercent === 100)).toBe(true);
  });
});
