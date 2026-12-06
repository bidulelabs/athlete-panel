import type { CourseSection, RacePoint, SectionEnd } from '@athlete-panel/contracts';
import { fixedSectionLimits, maxSectionCount } from './terrain-sections';

export type SectionDraft = { ends: SectionEnd[]; sectionTerrain: Record<string, number> };

export const shortestEditedSectionMeters = 100;
const roundingMeters = 10;

export function withCumulativeElevation(points: RacePoint[]): RacePoint[] {
  const complete = points.every((p) => p.elevationMeters !== null);
  let ascent = 0,
    descent = 0;
  return points.map((p, i) => {
    const previous = points[i - 1];
    if (
      complete &&
      previous &&
      previous.segment === p.segment &&
      p.distanceMeters > previous.distanceMeters
    ) {
      const delta = p.elevationMeters! - previous.elevationMeters!;
      ascent += Math.max(0, delta);
      descent += Math.max(0, -delta);
    }
    return {
      ...p,
      ascentSoFarMeters: complete ? ascent : null,
      descentSoFarMeters: complete ? descent : null,
    };
  });
}
type SoFarKey = 'ascentSoFarMeters' | 'descentSoFarMeters';
function soFarAt(points: readonly RacePoint[], distanceMeters: number, key: SoFarKey) {
  let low = 0,
    high = points.length - 1;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (points[middle]!.distanceMeters < distanceMeters) low = middle + 1;
    else high = middle;
  }
  const after = points[low]!,
    before = points[Math.max(0, low - 1)]!;
  const afterValue = after[key] ?? null,
    beforeValue = before[key] ?? null;
  if (afterValue === null || beforeValue === null) return null;
  if (after.distanceMeters <= before.distanceMeters) return afterValue;
  const fraction =
    (distanceMeters - before.distanceMeters) / (after.distanceMeters - before.distanceMeters);
  return beforeValue + (afterValue - beforeValue) * Math.min(1, Math.max(0, fraction));
}
export function sectionsFromEnds<End extends { toMeters: number }>(
  points: readonly RacePoint[],
  ends: readonly End[],
) {
  const difference = (key: SoFarKey, from: number, to: number) => {
    const start = soFarAt(points, from, key),
      end = soFarAt(points, to, key);
    return start === null || end === null ? null : end - start;
  };
  return ends.map((end, index) => {
    const fromMeters = ends[index - 1]?.toMeters ?? 0;
    return {
      ...end,
      index,
      fromMeters,
      ascentMeters: difference('ascentSoFarMeters', fromMeters, end.toMeters),
      descentMeters: difference('descentSoFarMeters', fromMeters, end.toMeters),
    };
  });
}
export function sectionEndsProblem(ends: readonly SectionEnd[], courseMeters: number) {
  if (new Set(ends.map((end) => end.id)).size !== ends.length)
    return 'Each section needs its own identity.';
  if (ends.some((end, i) => end.toMeters <= (ends[i - 1]?.toMeters ?? 0)))
    return 'Sections run from the start to the finish, each longer than zero.';
  return ends.at(-1)?.toMeters === courseMeters ? null : 'The last section must end at the finish.';
}
export const endsOf = (sections: readonly CourseSection[]): SectionEnd[] =>
  sections.map(({ id, toMeters }) => ({ id, toMeters }));
export function fixedSectionEnds(courseMeters: number, newId: () => string): SectionEnd[] {
  const limits = fixedSectionLimits(courseMeters).slice(1);
  if (limits.length > 1 && courseMeters - limits.at(-2)! < shortestEditedSectionMeters)
    limits.splice(-2, 1);
  return limits.map((toMeters) => ({ id: newId(), toMeters }));
}
const startOf = (ends: readonly SectionEnd[], position: number) =>
  ends[position - 1]?.toMeters ?? 0;
export function canSplit(ends: readonly SectionEnd[], position: number) {
  return (
    ends.length < maxSectionCount &&
    ends[position]!.toMeters - startOf(ends, position) >=
      2 * shortestEditedSectionMeters + roundingMeters * 2
  );
}
export function mergeWithNext(draft: SectionDraft, position: number): SectionDraft {
  const [kept, absorbed] = [draft.ends[position]!, draft.ends[position + 1]!];
  const sectionTerrain = { ...draft.sectionTerrain };
  if (sectionTerrain[kept.id] !== sectionTerrain[absorbed.id]) delete sectionTerrain[kept.id];
  delete sectionTerrain[absorbed.id];
  const ends = draft.ends.filter((end) => end.id !== kept.id);
  ends[position] = { id: kept.id, toMeters: absorbed.toMeters };
  return { ends, sectionTerrain };
}
export function moveEnd(draft: SectionDraft, position: number, toMeters: number): SectionDraft {
  const lowest = startOf(draft.ends, position) + shortestEditedSectionMeters,
    highest = draft.ends[position + 1]!.toMeters - shortestEditedSectionMeters;
  if (lowest > highest) return draft;
  const moved = Math.min(
    highest,
    Math.max(lowest, Math.round(toMeters / roundingMeters) * roundingMeters),
  );
  return {
    ...draft,
    ends: draft.ends.map((end, i) => (i === position ? { ...end, toMeters: moved } : end)),
  };
}
export function splitSection(draft: SectionDraft, position: number, newId: string): SectionDraft {
  const section = draft.ends[position]!;
  const middle =
    Math.round((startOf(draft.ends, position) + section.toMeters) / 2 / roundingMeters) *
    roundingMeters;
  const ends = [...draft.ends];
  ends.splice(position, 1, { id: newId, toMeters: middle }, section);
  const inherited = draft.sectionTerrain[section.id];
  return {
    ends,
    sectionTerrain:
      inherited === undefined
        ? draft.sectionTerrain
        : { ...draft.sectionTerrain, [newId]: inherited },
  };
}
