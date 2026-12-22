import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  emptyRaceReviewFields,
  eventSchema,
  raceReviewSchema,
  raceHistoryFromSearch,
  raceHistoryGrantSchema,
  type RaceReview,
  type RaceHistoryRow,
} from '@athlete-panel/contracts';
import { projectRaces, raceHistoryPage } from '../../plugins/race-analysis/race-history';
import { asMeters, clockText } from '../../plugins/race-analysis/history-filters';
import { reviewedRaceSeconds } from '../../plugins/training/race-result';

const access = { raceHistory: true, raceResults: true, activities: true, manual: true } as const;
function fixture() {
  const events = ['2024-12-31', '2025-01-01', '2025-01-02', '2025-01-03', '2025-01-04'].map(
    (date, i) =>
      eventSchema.parse({
        id: randomUUID(),
        title: 'Crête ' + date.slice(0, 4),
        kind: 'race',
        date,
        revision: 1,
        raceType: i === 3 ? 'road' : 'trail',
      }),
  );
  const outcomes: RaceReview['outcome'][] = ['finished', 'finished', 'missedCutoff', 'didNotStart'];
  const reviews = outcomes.map((outcome, i) => {
    const e = events[i]!;
    return raceReviewSchema.parse({
      ...emptyRaceReviewFields,
      id: randomUUID(),
      revision: 1,
      timezone: 'UTC',
      raceDate: e.date,
      eventId: e.id,
      planned: null,
      outcome,
      activity:
        i === 3
          ? null
          : {
              id: randomUUID(),
              startedAt: e.date + 'T08:00:00Z',
              distanceMeters: i === 2 ? 5000 : 10000,
              elevationGainMeters: i === 2 ? null : 0,
              averageHeartRate: null,
              durationSeconds: i === 2 ? 2000 : 3600 - i * 180,
            },
    });
  });
  return { events, reviews, links: [], workouts: [] };
}
const rows = () => projectRaces(fixture(), [], access);
it('counts results and unique recordings across pages, including partial DNFs and zero ascent', () => {
  const all = rows();
  const { totals, pages, rows: page } = raceHistoryPage(all, { limit: 2 }, access);
  expect(totals).toMatchObject({
    events: 5,
    finished: 2,
    starts: 3,
    dns: 1,
    dnf: 1,
    unknown: 1,
    distanceMeters: { count: 3, value: 25000 },
    ascentMeters: { count: 2, value: 0 },
  });
  expect(pages).toBe(3);
  expect(page).toHaveLength(2);
  const trail = raceHistoryPage(all, { type: 'trail', search: 'CRETE', limit: 1, page: 2 }, access);
  expect(trail.totals.events).toBe(4);
  expect(trail.seasonTotals.events).toBe(5);
  expect(trail.totals.distanceMeters.value).toBe(25000);
  expect(raceHistoryPage(all, { year: 2024 }, access).totals.events).toBe(1);
  expect(raceHistoryPage(all, { year: 2026 }, access).totals.distanceMeters.value).toBeNull();
  const dupe = { ...all.find((r) => r.status === 'dnf')!, id: randomUUID() };
  expect(raceHistoryPage([...all, dupe], {}, access).totals.distanceMeters).toEqual({
    count: 3,
    value: 25000,
  });
});
it.each(['watch', 'manual'] as const)(
  'counts a shared %s time once alongside owner timing regardless of sort',
  (source) => {
    const recorded = { ...rows()[0]!, timeSource: source, timeSeconds: 3700 };
    const owner = {
      ...recorded,
      id: randomUUID(),
      timeSource: 'owner' as const,
      timeSeconds: 3600,
    };
    const duplicate = { ...recorded, id: randomUUID(), ascentMeters: null };
    for (const direction of ['asc', 'desc'] as const) {
      const page = raceHistoryPage(
        [recorded, owner, duplicate],
        { sort: 'time', direction, limit: 1 },
        access,
      );
      expect(page.totals).toEqual(page.seasonTotals);
      expect(page.totals.times.owner).toEqual({ count: 1, value: 3600 });
      expect(page.totals.times[source]).toEqual({ count: 1, value: 3700 });
      expect(page.totals.distanceMeters).toEqual({ count: 1, value: 10000 });
      expect(page.totals.ascentMeters).toEqual({ count: 1, value: 0 });
    }
  },
);
it('distinguishes candidate editions from comparable owner-confirmed finishes', () => {
  const all = rows();
  const best = (set: RaceHistoryRow[]) => raceHistoryPage(set, { bestOnly: true }, access).rows;
  expect(best(all)).toEqual([]);
  expect(all[0]!.suggestions.length).toBeGreaterThan(0);
  const [one, two] = all.filter((r) => r.status === 'finished');
  const edition = { series: 'Ridge', variant: 'East', distanceMeters: 10000 };
  one!.edition = edition;
  two!.edition = { ...edition, distanceMeters: 11000 };
  expect(best(all)).toEqual([]);
  two!.edition = { ...edition, variant: 'West' };
  expect(best(all)).toEqual([]);
  two!.edition = { ...edition, series: 'Ridge+' };
  expect(best(all)).toEqual([]);
  two!.edition = edition;
  expect(best(all).map((r) => r.timeSeconds)).toEqual([3420]);
  expect(best([one!])).toEqual([]);
});
it('excludes a recording snapshot outside the selected day', () => {
  const facts = fixture();
  facts.reviews[0]!.activity!.startedAt = '2025-01-03T08:00:00Z';
  expect(projectRaces(facts, [], access)[0]).toMatchObject({
    hasActivity: false,
    activityId: null,
    distanceMeters: null,
    timeSeconds: null,
  });
});
it('keeps entered times separate and avoids pace from mismatched sources', () => {
  const facts = fixture();
  const r = facts.reviews[0]!;
  r.startedAt = '23:30';
  r.finishedAt = { time: '00:20', dayOffset: 1 };
  expect(reviewedRaceSeconds(r)).toBe(3000);
  const row = projectRaces(facts, [], access)[0]!;
  expect(row).toMatchObject({ timeSource: 'owner', timeSeconds: 3000, paceSecondsPerKm: null });
  r.startedAt = '08:00';
  r.finishedAt = { time: '09:00', dayOffset: 0 };
  expect(projectRaces(facts, [], access)[0]).toMatchObject({
    timeSource: 'watch',
    timeSeconds: 3600,
    paceSecondsPerKm: 360,
  });
  expect(asMeters('10', 'imperial')).toBe(16093);
  expect(asMeters('10', 'metric')).toBe(10000);
  expect(clockText(3661)).toBe('1:01:01');
});
it('does not turn a redacted recording into a missing one or count it in coverage', () => {
  const hidden = { ...access, activities: false, raceResults: false, manual: false };
  const list = projectRaces(fixture(), [], hidden);
  expect(
    list.every((r) => r.hasActivity === null && r.timeSeconds === null && r.activityId === null),
  ).toBe(true);
  expect(raceHistoryPage(list, { missing: 'activity' }, hidden).totals.events).toBe(0);
  const page = raceHistoryPage(list, { missing: 'result', search: 'Crête', year: 'all' }, hidden);
  expect(page.totals.events).toBe(1);
  expect(raceHistoryFromSearch(new URL(page.ownerPath, 'http://localhost').search)).toMatchObject({
    missing: 'result',
    search: 'Crête',
    year: 'all',
    page: 1,
  });
  expect(
    raceHistoryGrantSchema.safeParse({
      read: true,
      from: '2025-02-01',
      to: '2025-01-01',
      raceIds: 'all',
    }).success,
  ).toBe(false);
});
