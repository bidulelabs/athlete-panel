import { describe, expect, it } from 'vitest';
import type { RacePoint, SectionEnd } from '@athlete-panel/contracts';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { parseTrack } from '../../plugins/race-analysis/parse';
import {
  canSplit,
  endsOf,
  fixedSectionEnds,
  mergeWithNext,
  moveEnd,
  sectionEndsProblem,
  sectionsFromEnds,
  splitSection,
  withCumulativeElevation,
  type SectionDraft,
} from '../../plugins/race-analysis/section-layout';
import { maxSectionCount } from '../../plugins/race-analysis/terrain-sections';
import { courseTrackOf, flatClimbDescentProfile, profileGpx } from '../fixtures/race-analysis';

const idAt = (index: number) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`;
const endsAt = (...limits: number[]): SectionEnd[] =>
  limits.map((toMeters, index) => ({ id: idAt(index), toMeters }));
const draftOf = (
  ends: SectionEnd[],
  sectionTerrain: Record<string, number> = {},
): SectionDraft => ({
  ends,
  sectionTerrain,
});
const pointAt = (
  distanceMeters: number,
  elevationMeters: number | null,
  segment = 0,
): RacePoint => ({
  distanceMeters,
  latitude: 45,
  longitude: 6,
  elevationMeters,
  slopePercent: null,
  segment,
});

describe('cumulative climbing and descent', () => {
  it('adds up each climb and each descent along the points', () => {
    const climbed = withCumulativeElevation([
      pointAt(0, 100),
      pointAt(10, 130),
      pointAt(20, 110),
      pointAt(30, 150),
    ]);
    expect(climbed.map((point) => point.ascentSoFarMeters)).toEqual([0, 30, 30, 70]);
    expect(climbed.map((point) => point.descentSoFarMeters)).toEqual([0, 0, 20, 20]);
  });
  it('is unknown everywhere when one elevation is missing', () => {
    const climbed = withCumulativeElevation([pointAt(0, 100), pointAt(10, null), pointAt(20, 140)]);
    expect(climbed.map((point) => point.ascentSoFarMeters)).toEqual([null, null, null]);
    expect(climbed.map((point) => point.descentSoFarMeters)).toEqual([null, null, null]);
  });
  it('does not count the jump between two track segments', () => {
    const climbed = withCumulativeElevation([
      pointAt(0, 100, 0),
      pointAt(10, 120, 0),
      pointAt(20, 500, 1),
      pointAt(30, 510, 1),
    ]);
    expect(climbed.map((point) => point.ascentSoFarMeters)).toEqual([0, 20, 20, 30]);
  });
});

describe('sections resolved from their ends', () => {
  const track = courseTrackOf(
    analyzeTrack(
      parseTrack(
        { name: 'course.gpx', bytes: Buffer.from(profileGpx(flatClimbDescentProfile)) },
        'course',
      ),
    ),
  );
  const finish = track.distanceMeters;
  it.each([
    ['one section', [finish]],
    ['the suggested sections', track.sections.map((section) => section.toMeters)],
    ['ends the owner placed anywhere', [4130, 9000, 17250, finish]],
  ])('adds up to the climbing and descent of the whole course with %s', (_name, limits) => {
    const resolved = sectionsFromEnds(track.points, endsAt(...limits));
    expect(resolved.reduce((sum, section) => sum + section.ascentMeters!, 0)).toBeCloseTo(
      track.ascentMeters!,
    );
    expect(resolved.reduce((sum, section) => sum + section.descentMeters!, 0)).toBeCloseTo(
      track.descentMeters!,
    );
  });
  it('numbers sections from zero and starts each one where the previous one ends', () => {
    const resolved = sectionsFromEnds(track.points, endsAt(3000, 9000, finish));
    expect(
      resolved.map((section) => [section.index, section.fromMeters, section.toMeters]),
    ).toEqual([
      [0, 0, 3000],
      [1, 3000, 9000],
      [2, 9000, finish],
    ]);
  });
  it('finds more climbing in a section that covers the climb than in one that does not', () => {
    const [flat, climb] = sectionsFromEnds(track.points, endsAt(3000, 8000, finish));
    expect(flat!.ascentMeters).toBeLessThan(20);
    expect(climb!.ascentMeters).toBeGreaterThan(400);
  });
  it('keeps the owner ids of the ends it is given', () => {
    const resolved = sectionsFromEnds(track.points, endsAt(5000, finish));
    expect(resolved.map((section) => section.id)).toEqual([idAt(0), idAt(1)]);
  });
  it('has no climbing or descent for a course without complete elevation', () => {
    const resolved = sectionsFromEnds(
      withCumulativeElevation([pointAt(0, 100), pointAt(1000, null), pointAt(2000, 120)]),
      endsAt(1000, 2000),
    );
    expect(resolved.map((section) => [section.ascentMeters, section.descentMeters])).toEqual([
      [null, null],
      [null, null],
    ]);
  });
});

describe('what makes a list of section ends acceptable', () => {
  it('accepts ends that increase and finish at the end of the course', () => {
    expect(sectionEndsProblem(endsAt(4000, 9000, 12000), 12000)).toBeNull();
  });
  it('refuses two sections with the same id', () => {
    const [first, second] = endsAt(4000, 12000);
    expect(sectionEndsProblem([first!, { ...second!, id: first!.id }], 12000)).toMatch(
      /own identity/,
    );
  });
  it.each([
    ['a section of zero length', [4000, 4000, 12000]],
    ['ends that go backwards', [8000, 4000, 12000]],
    ['a first section that ends at the start', [0, 12000]],
  ])('refuses %s', (_name, limits) => {
    expect(sectionEndsProblem(endsAt(...limits), 12000)).toMatch(/longer than zero/);
  });
  it.each([
    ['before the finish', [4000, 11000]],
    ['past the finish', [4000, 13000]],
    ['an empty list', []],
  ])('refuses sections that end %s', (_name, limits) => {
    expect(sectionEndsProblem(endsAt(...limits), 12000)).toMatch(/must end at the finish/);
  });
});

describe('suggested and 5 km section ends', () => {
  it('cuts a course into 5 km parts with a last shorter part', () => {
    expect(fixedSectionEnds(12000, () => 'id').map((end) => end.toMeters)).toEqual([
      5000, 10000, 12000,
    ]);
  });
  it('folds a last part under 100 m into the one before it', () => {
    expect(fixedSectionEnds(10050, () => 'id').map((end) => end.toMeters)).toEqual([5000, 10050]);
  });
  it('gives each end its own id', () => {
    const ids = fixedSectionEnds(20000, () => crypto.randomUUID()).map((end) => end.id);
    expect(new Set(ids).size).toBe(4);
  });
  it('reads the ends back from resolved sections', () => {
    const sections = sectionsFromEnds([pointAt(0, 0), pointAt(10000, 0)], endsAt(4000, 10000)).map(
      (section) => ({ ...section }),
    );
    expect(endsOf(sections)).toEqual(endsAt(4000, 10000));
  });
});

describe('merging with the next section', () => {
  const [first, second, third] = endsAt(4000, 9000, 12000);
  it('keeps the first id and ends where the second ended', () => {
    const merged = mergeWithNext(draftOf([first!, second!, third!]), 0);
    expect(merged.ends).toEqual([{ id: first!.id, toMeters: 9000 }, third]);
  });
  it('keeps the terrain both sections shared', () => {
    const merged = mergeWithNext(
      draftOf([first!, second!, third!], { [first!.id]: 4, [second!.id]: 4, [third!.id]: 2 }),
      0,
    );
    expect(merged.sectionTerrain).toEqual({ [first!.id]: 4, [third!.id]: 2 });
  });
  it('falls back to the overall terrain when the two sections differed', () => {
    const merged = mergeWithNext(
      draftOf([first!, second!, third!], { [first!.id]: 4, [second!.id]: 2 }),
      0,
    );
    expect(merged.sectionTerrain).toEqual({});
  });
  it('falls back to the overall terrain when only one of the two had its own', () => {
    expect(
      mergeWithNext(draftOf([first!, second!, third!], { [first!.id]: 4 }), 0).sectionTerrain,
    ).toEqual({});
    expect(
      mergeWithNext(draftOf([first!, second!, third!], { [second!.id]: 4 }), 0).sectionTerrain,
    ).toEqual({});
  });
  it('leaves the terrain of the other sections alone', () => {
    const merged = mergeWithNext(draftOf([first!, second!, third!], { [third!.id]: 3 }), 0);
    expect(merged.sectionTerrain).toEqual({ [third!.id]: 3 });
  });
});

describe('moving the end of a section', () => {
  const ends = endsAt(4000, 9000, 12000);
  it('moves the end and rounds it to 10 m', () => {
    expect(moveEnd(draftOf(ends), 0, 5234).ends.map((end) => end.toMeters)).toEqual([
      5230, 9000, 12000,
    ]);
  });
  it('stops 100 m before the end of the next section', () => {
    expect(moveEnd(draftOf(ends), 0, 20000).ends[0]!.toMeters).toBe(8900);
  });
  it('stops 100 m after the start of the section', () => {
    expect(moveEnd(draftOf(ends), 1, 100).ends[1]!.toMeters).toBe(4100);
    expect(moveEnd(draftOf(ends), 0, -500).ends[0]!.toMeters).toBe(100);
  });
  it('changes nothing when the two neighbours leave no room', () => {
    const tight = draftOf(endsAt(150, 250, 300));
    expect(moveEnd(tight, 1, 270)).toBe(tight);
  });
  it('keeps ids and terrain', () => {
    const draft = draftOf(ends, { [ends[0]!.id]: 3 });
    const moved = moveEnd(draft, 0, 5000);
    expect(moved.ends.map((end) => end.id)).toEqual(ends.map((end) => end.id));
    expect(moved.sectionTerrain).toEqual({ [ends[0]!.id]: 3 });
  });
});

describe('splitting a section', () => {
  const ends = endsAt(4000, 9000, 12000);
  const newId = idAt(50);
  it('cuts it in the middle, the new first half taking the new id', () => {
    const split = splitSection(draftOf(ends), 1, newId);
    expect(split.ends).toEqual([ends[0], { id: newId, toMeters: 6500 }, ends[1], ends[2]]);
  });
  it('gives both halves the terrain of the section it cut', () => {
    const split = splitSection(draftOf(ends, { [ends[1]!.id]: 4 }), 1, newId);
    expect(split.sectionTerrain).toEqual({ [ends[1]!.id]: 4, [newId]: 4 });
  });
  it('adds no terrain when the section followed the overall level', () => {
    expect(splitSection(draftOf(ends), 1, newId).sectionTerrain).toEqual({});
  });
  it('rounds the cut to 10 m', () => {
    const odd = draftOf(endsAt(4000, 9005, 12000));
    expect(splitSection(odd, 1, newId).ends[1]!.toMeters).toBe(6500);
  });
  it('is possible only for a section at least 220 m long', () => {
    const short = endsAt(210, 430, 12000);
    expect(canSplit(short, 0)).toBe(false);
    expect(canSplit(short, 1)).toBe(true);
    expect(canSplit(short, 2)).toBe(true);
  });
  it('is not possible once the course has the most sections it can hold', () => {
    const full = endsAt(
      ...Array.from({ length: maxSectionCount }, (_, index) => (index + 1) * 1000),
    );
    expect(canSplit(full, 0)).toBe(false);
    expect(canSplit(full.slice(0, -1), 0)).toBe(true);
  });
});
