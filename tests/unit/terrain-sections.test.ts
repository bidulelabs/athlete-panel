import { describe, expect, it } from 'vitest';
import type { RacePoint } from '@athlete-panel/contracts';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { parseTrack } from '../../plugins/race-analysis/parse';
import {
  maxSectionCount,
  terrainKind,
  terrainSectionLimits,
} from '../../plugins/race-analysis/terrain-sections';
import { flatClimbDescentProfile, profileGpx, syntheticGpx } from '../fixtures/race-analysis';

const analyze = (text: string) =>
  analyzeTrack(parseTrack({ name: 'course.gpx', bytes: Buffer.from(text) }, 'course'));
const kindsOf = (track: Pick<ReturnType<typeof analyze>, 'sections'>) =>
  track.sections.map(({ ascentMeters, descentMeters, fromMeters, toMeters }) =>
    terrainKind(ascentMeters! - descentMeters!, toMeters - fromMeters),
  );
const cutsOf = (track: ReturnType<typeof analyze>) =>
  track.sections.slice(1).map((s) => s.fromMeters);
const finishWithRollingBumps = [{ fromKm: 21, toKm: 25, amplitudeMeters: 20, periodKm: 0.8 }];
const mixedTrailProfile = [
  [0, 800],
  [5, 780],
  [7, 1190],
  [15, 1320],
  [18, 760],
  [30, 830],
  [36, 1330],
  [36.6, 1330],
  [41, 1750],
  [46, 1780],
  [52, 1150],
  [53, 1150],
  [58, 900],
] as const;
const mixedTrailBumps = [
  { fromKm: 7, toKm: 15, amplitudeMeters: 35, periodKm: 1.2 },
  { fromKm: 18, toKm: 30, amplitudeMeters: 10, periodKm: 2 },
  { fromKm: 41, toKm: 46, amplitudeMeters: 15, periodKm: 1 },
];

describe('sections that follow the terrain', () => {
  it('cuts a flat start, one climb with a bench in it, a descent and a rolling finish', () => {
    const track = analyze(profileGpx(flatClimbDescentProfile, { bumps: finishWithRollingBumps }));
    expect(track.sectionLayout).toBe('terrain');
    expect(kindsOf(track)).toEqual(['flat', 'climb', 'descent', 'flat']);
    [3000, 13000, 21000].forEach((expected, i) =>
      expect(Math.abs(cutsOf(track)[i]! - expected)).toBeLessThan(700),
    );
  });
  it('keeps a gentle climb and the steep wall after it as two sections', () => {
    const track = analyze(
      profileGpx([
        [0, 500],
        [3, 500],
        [8, 750],
        [12, 1350],
      ]),
    );
    expect(kindsOf(track)).toEqual(['flat', 'climb', 'climb']);
    expect(Math.abs(cutsOf(track)[1]! - 8000)).toBeLessThan(500);
  });
  it('does not turn the bumps of a ridge into climbs and descents', () => {
    const track = analyze(profileGpx(mixedTrailProfile, { bumps: mixedTrailBumps }));
    const steepClimb = track.sections.find((s) => s.fromMeters > 4000 && s.toMeters < 8000)!;
    expect(steepClimb.ascentMeters).toBeGreaterThan(400);
    const ridge = track.sections.filter((s) => s.toMeters > 8000 && s.fromMeters < 14000);
    expect(kindsOf({ sections: ridge })).toEqual(ridge.map(() => 'flat'));
    const technicalDescent = track.sections.find(
      (s) => s.fromMeters > 13000 && s.toMeters < 19000,
    )!;
    expect(technicalDescent.descentMeters).toBeGreaterThan(500);
  });
  it.each([
    ['issue example', profileGpx(flatClimbDescentProfile, { bumps: finishWithRollingBumps })],
    ['mixed trail', profileGpx(mixedTrailProfile, { bumps: mixedTrailBumps })],
    ['two half waves', syntheticGpx()],
  ])('adds the sections of the %s up to the course', (_name, text) => {
    const track = analyze(text);
    expect(track.sections[0]!.fromMeters).toBe(0);
    expect(track.sections.at(-1)!.toMeters).toBe(track.distanceMeters);
    track.sections
      .slice(1)
      .forEach((s, i) => expect(s.fromMeters).toBe(track.sections[i]!.toMeters));
    expect(track.sections.reduce((sum, s) => sum + s.ascentMeters!, 0)).toBeCloseTo(
      track.ascentMeters!,
    );
    expect(track.sections.reduce((sum, s) => sum + s.descentMeters!, 0)).toBeCloseTo(
      track.descentMeters!,
    );
  });
  it('gives the same sections for a quiet and a noisy GPS', () => {
    const quiet = analyze(
      profileGpx(flatClimbDescentProfile, { bumps: finishWithRollingBumps, noiseMeters: 1.5 }),
    );
    const noisy = analyze(
      profileGpx(flatClimbDescentProfile, { bumps: finishWithRollingBumps, noiseMeters: 8 }),
    );
    expect(kindsOf(noisy)).toEqual(kindsOf(quiet));
    cutsOf(quiet).forEach((cut, i) => expect(Math.abs(cutsOf(noisy)[i]! - cut)).toBeLessThan(300));
  });
  it('keeps one section for a flat course and for a course shorter than the shortest section', () => {
    const flat = analyze(
      profileGpx([
        [0, 500],
        [20, 500],
      ]),
    );
    expect(flat.sections).toHaveLength(1);
    const short = analyze(
      profileGpx([
        [0, 500],
        [0.8, 560],
      ]),
    );
    expect(short.sections).toHaveLength(1);
    expect(short.sections[0]!.toMeters).toBe(short.distanceMeters);
  });
});
describe('5 km sections', () => {
  it.each([
    ['no elevation', syntheticGpx({ elevation: 'none' })],
    ['a missing elevation', syntheticGpx({ elevation: 'partial' })],
  ])('stay when the file has %s', (_name, text) => {
    const track = analyze(text);
    expect(track.sectionLayout).toBe('fixed');
    expect(track.sections).toHaveLength(9);
    expect(track.sections[0]).toMatchObject({
      fromMeters: 0,
      toMeters: 5000,
      ascentMeters: null,
      descentMeters: null,
    });
  });
  it('stay when the track has a gap', () => {
    const text = profileGpx(
      [
        [0, 500],
        [6, 1100],
        [12, 500],
      ],
      { gapAtKm: 6 },
    );
    const track = analyze(text);
    expect(track.hasGaps).toBe(true);
    expect(track.sectionLayout).toBe('fixed');
    expect(track.sections).toHaveLength(3);
  });
});
describe('section limits of a very long course', () => {
  const triangleWave = (points: number, halfWaveMeters: number, riseMeters: number): RacePoint[] =>
    Array.from({ length: points }, (_, i) => {
      const distanceMeters = i * 25,
        phase = (distanceMeters % (2 * halfWaveMeters)) / halfWaveMeters;
      return {
        distanceMeters,
        latitude: 45 + distanceMeters / 111195,
        longitude: 6,
        elevationMeters: riseMeters * (phase <= 1 ? phase : 2 - phase),
        slopePercent: null,
        segment: 0,
      };
    });
  it('never exceeds the section count the contract allows', () => {
    const points = triangleWave(24001, 2000, 130);
    const limits = terrainSectionLimits(points);
    expect(limits.length - 1).toBeLessThanOrEqual(maxSectionCount);
    expect(limits[0]).toBe(0);
    expect(limits.at(-1)).toBe(points.at(-1)!.distanceMeters);
  });
  it('finishes quickly on 1,000 km of noisy elevation', () => {
    let seed = 5;
    const noise = () =>
      ((seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296 - 0.5) * 60;
    const points = triangleWave(40001, 2000, 0).map((p) => ({ ...p, elevationMeters: noise() }));
    const limits = terrainSectionLimits(points);
    expect(limits.length - 1).toBeLessThanOrEqual(maxSectionCount);
  });
  it('keeps every climb of a course that stays under the limit', () => {
    expect(terrainSectionLimits(triangleWave(4001, 2000, 130)).length - 1).toBe(50);
  });
});
