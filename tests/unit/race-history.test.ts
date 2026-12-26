import { ride } from '../fixtures/benchmark-recordings';
import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  emptyRaceReviewFields,
  describeAgentAccess,
  grantScopeSchema,
  eventSchema,
  raceReviewSchema,
  raceHistoryFromSearch,
  raceHistoryGrantSchema,
  type RaceReview,
  type RaceHistoryRow,
} from '@athlete-panel/contracts';
import { reviewActivity } from '../../plugins/race-analysis/race-review';
import { raceOverview } from '../../plugins/race-analysis/overview-model';
import { projectRaces, raceHistoryPage } from '../../plugins/race-analysis/race-history';
import { asMeters, clockText } from '../../plugins/race-analysis/history-filters';
import { reviewedRaceSeconds } from '../../plugins/training/race-result';

const access = { raceHistory: true, raceResults: true, activities: true, manual: true } as const;
it.each([false, true])(
  'describes result drafts consistently alongside matching access %s',
  (matching) => {
    const dates = { from: '2025-01-01', to: '2025-12-31' };
    const grant = grantScopeSchema.parse({
      version: 2,
      planning: null,
      history: {
        ...dates,
        weekStartsOn: 1,
        includeNotes: false,
        categories: matching ? ['activities'] : [],
        ...(matching && { raceMatching: { raceIds: 'all', propose: true, importRoutes: false } }),
        raceHistory: {
          ...dates,
          read: true,
          raceIds: 'all',
          raceResults: { read: true, structured: true, published: true, propose: true },
        },
      },
    });
    const description = describeAgentAccess(grant).join(' ');
    expect(description).toContain('Result proposals allowed');
    expect(description).toContain('selected competitor references shared');
    expect(description).not.toMatch(
      /Only race recording proposals|Proposal submission is not permitted/,
    );
  },
);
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
it('uses the entire paused recording for watch time, pace and the official difference', () => {
  const facts = fixture();
  const e = facts.events[0]!,
    review = facts.reviews[0]!;
  review.officialSeconds = 630;
  const recording = { ...ride(e.date, 200, 600, review.activity!.id), elapsedSeconds: 660 };
  const row = projectRaces(facts, [recording], { ...access, structured: true }).find(
    (r) => r.id === e.id,
  )!;
  expect(reviewActivity(recording).durationSeconds).toBe(660);
  expect(row.recording).toMatchObject({ durationSeconds: 660 });
  expect(row.result?.watch).toMatchObject({ durationSeconds: 660 });
  expect(row.result?.watch?.differenceSeconds).toBe(30);
});
const rows = () => projectRaces(fixture(), [], access);
it('moves from preparation to race day to past without inferring an outcome from a recording', () => {
  const facts = fixture();
  const race = facts.events[0]!;
  facts.reviews[0]!.outcome = null;
  const history = raceHistoryPage(projectRaces(facts, [], access), {}, access);
  expect(raceOverview({ race, today: '2024-12-30' }).state).toBe('upcoming');
  const day = raceOverview({ race, today: race.date, history });
  expect(day.state).toBe('raceDay');
  expect(day.actions.map((a) => a.label)).toEqual(['Record result', 'Find activity']);
  expect(raceOverview({ race, today: '2025-01-01', history }).state).toBe('past');
  history.rows.find((r) => r.id === race.id)!.status = 'finished';
  expect(raceOverview({ race, today: race.date, history }).state).toBe('reviewed');
  const conflict = raceOverview({ race, today: race.date, history, conflict: true });
  expect(conflict.actions.map((a) => a.label)).toEqual(['Check saved review']);
  expect(conflict.result).toBeUndefined();
});

it('compares only a pre-start elapsed forecast to an official or elapsed finish', () => {
  const facts = fixture();
  const race = facts.events[0]!;
  facts.reviews[0]!.officialSeconds = 3590;
  const rights = { ...access, structured: true };
  const history = raceHistoryPage(projectRaces(facts, [], rights), {}, rights);
  const row = history.rows.find((r) => r.id === race.id)!;
  const result = () => raceOverview({ race, today: race.date, history }).result;
  row.result!.snapshot = 'beforeStart';
  row.result!.forecastSeconds = 3605;
  expect(result()).toMatchObject({ forecastDifferenceSeconds: -15, watchDifferenceSeconds: 10 });
  for (const timeSource of ['watch', 'manual'] as const) {
    row.timeSource = timeSource;
    expect(result()?.forecastDifferenceSeconds).toBeUndefined();
  }
  row.timeSource = 'owner';
  expect(result()?.forecastDifferenceSeconds).toBe(-15);
  for (const snapshot of ['afterStart', 'unknown', null] as const) {
    row.result!.snapshot = snapshot;
    expect(result()?.forecastDifferenceSeconds).toBeUndefined();
  }
});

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

it('separates official results from recorded pace and includes partial DNF distance without a watch', () => {
  const facts = fixture();
  const first = facts.reviews[0]!;
  first.officialSeconds = 6128;
  first.activity!.durationSeconds = 6252;
  const partial = facts.reviews[2]!;
  partial.outcome = 'didNotFinish';
  partial.activity = null;
  partial.partialDistanceMeters = 0;
  const allowed = { ...access, structured: true };
  const rows = projectRaces(facts, [], allowed);
  expect(rows[0]).toMatchObject({
    timeSource: 'official',
    timeSeconds: 6128,
    paceSecondsPerKm: 625.2,
    result: { watch: { durationSeconds: 6252, differenceSeconds: 124 } },
  });
  expect(rows[2]).toMatchObject({ status: 'dnf', distanceMeters: 0, timeSeconds: null });
  const page = raceHistoryPage(rows, { status: 'dnf' }, allowed);
  expect(page.totals.distanceMeters).toEqual({ count: 1, value: 0 });
  expect(page.seasonTotals.times.official).toEqual({ count: 1, value: 6128 });
  expect(projectRaces(facts, [], access)[0]).toMatchObject({
    timeSeconds: 6252,
    timeSource: 'watch',
  });
});

it('carries a cycling race through the history as cycling, not as a trail race', () => {
  // The projection declared its own trail-or-road pair beside the canonical list, so a
  // cycling race reached the history typed as something it is not, was labelled Trail and
  // could not be filtered for.
  const facts = fixture();
  const events = facts.events.map((event, i) =>
    eventSchema.parse({ ...event, raceType: i === 0 ? 'cycling' : event.raceType }),
  );
  const projected = projectRaces({ ...facts, events }, [], access);
  const cycling = projected.find((row) => row.id === events[0]!.id)!;
  expect(cycling.type).toBe('cycling');
  expect(raceHistoryPage(projected, { type: 'cycling' }, access).rows.map((r) => r.type)).toEqual([
    'cycling',
  ]);
});

it('counts all 140 watch minutes when 48 official minutes lead the rows and scopes each missing link', () => {
  const facts = fixture();
  const rights = { ...access, structured: true };
  const reviews = facts.events.slice(0, 4).map((e, i) => ({
    ...facts.reviews[0]!,
    eventId: e.id,
    raceDate: e.date,
    id: randomUUID(),
    outcome: i < 2 ? ('finished' as const) : null,
    officialSeconds: i < 2 ? 60 * (19 + 10 * i) : null,
    activity: {
      ...facts.reviews[0]!.activity!,
      id: randomUUID(),
      startedAt: e.date + 'T08:00:00Z',
      durationSeconds: 60 * (20 + 10 * i),
    },
  }));
  const base = { ...facts, events: facts.events.slice(0, 4), reviews };
  const all = projectRaces(base, [], rights);
  for (const row of all) row.provider = 'garmin';
  all[0]!.track = 'recorded';
  all[0]!.hasRoute = true;
  all[1]!.track = 'courseCopy';
  all[1]!.hasRoute = true;
  const page = raceHistoryPage(
    all,
    { search: 'Crête', sort: 'time', direction: 'asc', page: 2, limit: 2 },
    rights,
  );
  expect(page.totals).toMatchObject({
    events: 4,
    starts: 2,
    unknown: 2,
    recorded: { recordings: 4, durationSeconds: { value: 8400, count: 4 } },
    coverage: {
      activities: { count: 4, eligible: 4 },
      results: { count: 2, eligible: 4 },
      tracks: { count: 1, eligible: 4 },
    },
    times: { official: { count: 2, value: 2880 }, watch: { count: 2, value: 5400 } },
  });
  expect(page.incomplete?.count).toBe(3);
  expect(page.missingPaths?.activity).toBeUndefined();
  const filter = raceHistoryFromSearch(
    new URL(page.missingPaths!.route!, 'https://example.org').search,
  );
  expect(filter).toMatchObject({
    missing: 'route',
    search: 'Crête',
    page: 1,
    limit: 2,
    sort: 'time',
    direction: 'asc',
  });
  const missing = raceHistoryPage(all, filter, rights);
  expect(missing.totals.events).toBe(3);
  expect(missing.rows[0]).toMatchObject({
    hasActivity: true,
    track: 'courseCopy',
    recording: { durationSeconds: 1800 },
  });
  const intersection = raceHistoryFromSearch(
    new URL(missing.missingPaths!.result!, 'https://example.org').search,
  );
  expect(intersection).toMatchObject({ missing: 'result', alsoMissing: ['route'] });
  expect(raceHistoryPage(all, intersection, rights).totals.events).toBe(2);
  for (const r of reviews) r.officialSeconds = null;
  expect(raceHistoryPage(projectRaces(base, [], rights), {}, rights).totals.recorded).toEqual(
    page.totals.recorded,
  );
});

it('separates zero, missing, duplicate snapshots, reported partials, standalone GPS and DNS', () => {
  const f = fixture(),
    rights = { ...access, structured: true };
  const dnf = f.reviews[2]!;
  dnf.activity!.distanceMeters = null;
  dnf.activity!.durationSeconds = null;
  dnf.partialDistanceMeters = 7900;
  const event = f.events[4]!;
  const all = projectRaces(
    {
      ...f,
      links: [
        {
          id: randomUUID(),
          eventId: event.id,
          date: event.date,
          title: event.title,
          provider: null,
          activityId: null,
          activityRevision: null,
          revision: 1,
          recording: null,
          route: { assetId: randomUUID(), source: 'manual' },
        },
      ],
    },
    [],
    rights,
  );
  for (const row of all) if (row.hasActivity) row.provider = 'garmin';
  const duplicate = { ...all[0]!, id: randomUUID() };
  const t = raceHistoryPage([...all, duplicate], {}, rights).totals;
  expect(t).toMatchObject({
    starts: 4,
    dnf: 1,
    dns: 1,
    coverage: {
      results: { count: 5, eligible: 6 },
      activities: { count: 4, eligible: 5 },
      tracks: { count: 1, eligible: 5 },
    },
    recorded: {
      recordings: 3,
      durationSeconds: { value: 7020, count: 2 },
      distanceMeters: { value: 20000, count: 2 },
      ascentMeters: { value: 0, count: 2 },
    },
    reportedPartialMeters: { value: 7900, count: 1 },
  });
  expect(raceHistoryPage(all, { missing: 'activity' }, rights).rows.map((r) => r.id)).toEqual([
    event.id,
  ]);
  expect(raceHistoryPage(all, { missing: 'route' }, rights).totals.events).toBe(3);
  expect(raceHistoryPage(all, { minMeters: 1, status: 'dnf' }, rights).rows).toHaveLength(0);
});

it('previews off-page gaps and counts each measurement across both pages', () => {
  const original = rows()[0]!;
  const all = Array.from({ length: 25 }, (_, i) => ({
    ...original,
    id: randomUUID(),
    activityId: randomUUID(),
    title: 'Run ' + i,
    status: i === 0 ? ('unknown' as const) : original.status,
  }));
  const a = raceHistoryPage(all, { page: 1 }, access),
    b = raceHistoryPage(all, { page: 2 }, access);
  expect(a.rows).toHaveLength(20);
  expect(b.rows).toHaveLength(5);
  expect(b.pages).toBe(2);
  expect(a.totals).toEqual(b.totals);
  expect(a.incomplete).toEqual(b.incomplete);
  expect(b.totals.recorded?.durationSeconds).toEqual({ count: 25, value: 90000 });
  expect(b.totals.coverage?.results).toEqual({ count: 24, eligible: 25 });
  expect(b.incomplete?.preview).toHaveLength(5);
});

it('retains the association of a DNS, excludes its measurements and suppresses recording prompts', () => {
  const f = fixture();
  f.reviews[0]!.outcome = 'didNotStart';
  const race = projectRaces(f, [], access)[0]!;
  const page = raceHistoryPage([race], {}, access);
  expect(page.rows[0]).toMatchObject({
    hasActivity: true,
    status: 'dns',
    missing: [],
    distanceMeters: null,
    timeSeconds: null,
  });
  expect(page.totals.recorded).toMatchObject({
    recordings: 0,
    durationSeconds: { value: null, count: 0 },
  });
  expect(page.totals.coverage).toEqual({
    results: { count: 1, eligible: 1 },
    activities: { count: 0, eligible: 0 },
    tracks: { count: 0, eligible: 0 },
  });
  expect(page.missingPaths).toEqual({});
});
