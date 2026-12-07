import { describe, expect, it } from 'vitest';
import { climbAtPoint, sectionAt } from '../../plugins/race-analysis/cursor-stats';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { parseTrack } from '../../plugins/race-analysis/parse';
import { slopeBandKey } from '../../plugins/race-analysis/presentation';
import { syntheticGpx } from '../fixtures/race-analysis';

type ProfilePoint = { km: number; elevation: number };
const metersPerDegree = 111195;
const gpxOf = (...segments: ProfilePoint[][]) =>
  `<?xml version="1.0" encoding="UTF-8"?><gpx version="1.1" xmlns="http://www.topografix.com/GPX/1/1"><trk>${segments
    .map(
      (segment) =>
        `<trkseg>${segment
          .map(
            (p) =>
              `<trkpt lat="${(45 + (p.km * 1000) / metersPerDegree).toFixed(7)}" lon="6"><ele>${p.elevation.toFixed(2)}</ele></trkpt>`,
          )
          .join('')}</trkseg>`,
    )
    .join('')}</trk></gpx>`;
const analyze = (text: string) =>
  analyzeTrack(parseTrack({ name: 'course.gpx', bytes: Buffer.from(text) }, 'course'));
const profile = (kilometers: number, stepKm: number, elevationAt: (km: number) => number) =>
  Array.from({ length: Math.round(kilometers / stepKm) + 1 }, (_, i) => ({
    km: i * stepKm,
    elevation: elevationAt(i * stepKm),
  }));
const randomWalkProfile = (kilometers: number, noiseMeters: number): ProfilePoint[] => {
  let seed = 7,
    elevation = 400,
    trend = 0.08;
  const next = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  return Array.from({ length: kilometers * 100 }, (_, i) => {
    if (i % 200 === 0) trend = (next() - 0.5) * 0.4;
    elevation = Math.min(3200, Math.max(150, elevation + trend * 10 + (next() - 0.5) * 0.6));
    return { km: i / 100, elevation: elevation + (next() - 0.5) * 2 * noiseMeters };
  });
};
const climbOf = (text: string) => {
  const track = analyze(text);
  return {
    track,
    climb: {
      climbed: track.points.map((point) => point.ascentSoFarMeters!),
      descended: track.points.map((point) => point.descentSoFarMeters!),
    },
  };
};
const neverDecreases = (values: number[]) => values.every((v, i) => i === 0 || v >= values[i - 1]!);

describe('climb and descent so far at each point of the course', () => {
  it('starts at zero and ends on the totals shown in the course summary', () => {
    const { track, climb } = climbOf(syntheticGpx());
    expect(climb.climbed).toHaveLength(track.points.length);
    expect(climb.descended).toHaveLength(track.points.length);
    expect(climb.climbed[0]).toBe(0);
    expect(climb.descended[0]).toBe(0);
    expect(climb.climbed.at(-1)).toBe(track.ascentMeters!);
    expect(climb.descended.at(-1)).toBe(track.descentMeters!);
    expect(neverDecreases(climb.climbed)).toBe(true);
    expect(neverDecreases(climb.descended)).toBe(true);
  });

  it('still ends on the totals when a long course keeps only every third measured point', () => {
    const { track, climb } = climbOf(gpxOf(randomWalkProfile(100, 4)));
    expect(track.points.length).toBeGreaterThan(1300);
    expect(track.points.length).toBeLessThan(1500);
    expect(climb.climbed.at(-1)).toBe(track.ascentMeters!);
    expect(climb.descended.at(-1)).toBe(track.descentMeters!);
    expect(neverDecreases(climb.climbed)).toBe(true);
    expect(neverDecreases(climb.descended)).toBe(true);
  });

  it('counts the climb on the way out and the descent on the way back of an out-and-back', () => {
    const { track, climb } = climbOf(
      gpxOf(profile(10, 0.1, (km) => (km <= 5 ? 500 + 100 * km : 1000 - 100 * (km - 5)))),
    );
    const turnaround = track.points.findIndex((p) => p.distanceMeters >= 5000);
    expect(climb.climbed[turnaround]).toBeGreaterThan(track.ascentMeters! * 0.95);
    expect(climb.descended[turnaround]).toBeLessThan(track.descentMeters! * 0.05);
    expect(climb.descended.at(-1)).toBe(track.descentMeters!);
  });

  it('keeps the descent at zero on a course that only climbs, and both at zero on a flat one', () => {
    const climbing = climbOf(gpxOf(profile(10, 0.1, (km) => 500 + 100 * km)));
    expect(climbing.climb.descended.every((meters) => meters === 0)).toBe(true);
    expect(climbing.climb.climbed.at(-1)).toBe(climbing.track.ascentMeters!);
    const flat = climbOf(gpxOf(profile(10, 0.1, () => 800))).climb;
    expect(flat.climbed.every((meters) => meters === 0)).toBe(true);
    expect(flat.descended.every((meters) => meters === 0)).toBe(true);
  });

  it('does not count the height jump between two track segments', () => {
    const { track, climb } = climbOf(
      gpxOf(
        profile(5, 0.1, (km) => 500 + 40 * km),
        profile(5, 0.1, (km) => 1500 + 20 * km).map((p) => ({ ...p, km: p.km + 5 })),
      ),
    );
    const secondSegmentStart = track.points.findIndex(
      (p, i) => i > 0 && p.segment !== track.points[i - 1]!.segment,
    );
    expect(secondSegmentStart).toBeGreaterThan(0);
    expect(track.ascentMeters!).toBeLessThan(400);
    expect(climb.climbed[secondSegmentStart]).toBe(climb.climbed[secondSegmentStart - 1]);
    expect(climb.descended[secondSegmentStart]).toBe(climb.descended[secondSegmentStart - 1]);
  });

  it('gives nothing when the file has no elevation or only some of it', () => {
    for (const elevation of ['none', 'partial'] as const) {
      const track = analyze(syntheticGpx({ elevation }));
      expect(track.points.every((point) => point.ascentSoFarMeters === null)).toBe(true);
      expect(track.points.every((point) => point.descentSoFarMeters === null)).toBe(true);
      expect(climbAtPoint(track, track.points[0]!)).toBeNull();
    }
  });

  it('puts a short hill that falls between displayed points of a long course where it is, and the totals at the finish', () => {
    const hillFrom = 60.01,
      hillTo = 60.08;
    const { track, climb } = climbOf(
      gpxOf(
        Array.from({ length: 15001 }, (_, i) => ({
          km: i * 0.01,
          elevation: i * 0.01 >= hillFrom && i * 0.01 <= hillTo ? 425 : 400,
        })),
      ),
    );
    expect(track.points.length).toBeLessThan(1700);
    expect(track.ascentMeters!).toBeGreaterThan(24);
    expect(track.descentMeters!).toBeGreaterThan(24);
    const before = track.points.findIndex((p) => p.distanceMeters > 50000);
    const after = track.points.findIndex((p) => p.distanceMeters > 70000);
    expect(climb.climbed[before]).toBe(0);
    expect(climb.descended[before]).toBe(0);
    expect(climb.climbed[after]).toBeCloseTo(track.ascentMeters!, 6);
    expect(climb.descended[after]).toBeCloseTo(track.descentMeters!, 6);
    expect(climb.climbed.at(-1)).toBe(track.ascentMeters!);
    expect(climb.descended.at(-1)).toBe(track.descentMeters!);
  });

  it('reads the climb and what is left to climb at a point', () => {
    const { track } = climbOf(gpxOf(profile(10, 0.1, (km) => 500 + 100 * km)));
    const middle = track.points[Math.floor(track.points.length / 2)]!;
    const atMiddle = climbAtPoint(track, middle)!;
    expect(atMiddle.climbedMeters).toBe(middle.ascentSoFarMeters);
    expect(atMiddle.climbedMeters + atMiddle.toFinishMeters).toBeCloseTo(track.ascentMeters!, 6);
    expect(climbAtPoint(track, track.points.at(-1)!)!.toFinishMeters).toBe(0);
  });
});

describe('slope bands', () => {
  it('puts each limit in the band the legend names', () => {
    expect([-10.1, -10, -3.1, -3, 3, 3.1, 10, 10.1].map((slope) => slopeBandKey(slope))).toEqual([
      'down-steep',
      'down',
      'down',
      'flat',
      'flat',
      'up',
      'up',
      'up-steep',
    ]);
    expect(slopeBandKey(null)).toBe('unknown');
  });
});

describe('section at a distance', () => {
  const sectionsOf3 = [0, 1, 2].map((index) => ({
    id: `00000000-0000-4000-8000-00000000000${index}`,
    index,
    fromMeters: index * 5000,
    toMeters: (index + 1) * 5000,
    ascentMeters: 0,
    descentMeters: 0,
  }));

  it('finds the section containing the distance, starting a new one on its boundary', () => {
    expect(sectionAt(sectionsOf3, 0).index).toBe(0);
    expect(sectionAt(sectionsOf3, 4999).index).toBe(0);
    expect(sectionAt(sectionsOf3, 5000).index).toBe(1);
    expect(sectionAt(sectionsOf3, 12000).index).toBe(2);
  });

  it('stays on the last section at the finish', () => {
    expect(sectionAt(sectionsOf3, 15000).index).toBe(2);
  });
});
