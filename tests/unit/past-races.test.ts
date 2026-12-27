import { randomUUID } from 'node:crypto';
import { it, expect } from 'vitest';
import {
  pastRaceDraftSchema,
  type PastRaceDraft,
  type TrainingEvent,
} from '@athlete-panel/contracts';
import { inputRow, pastedRows, validateInput } from '../../plugins/race-analysis/past-race-input';
import {
  compareRace,
  matchingIdentity,
  recordingWarnings,
} from '../../plugins/race-analysis/past-race-matches';

const draft: PastRaceDraft = {
  draftRef: randomUUID(),
  title: 'Trail du Château',
  date: '2024-07-14',
  raceType: 'trail',
  sourceUrl: 'https://example.test/athlete/results',
  editionId: 'A-42',
  distanceMeters: 10000,
};
const event: TrainingEvent = {
  id: randomUUID(),
  revision: 1,
  kind: 'race',
  date: draft.date,
  notes: '',
  title: 'TRAIL DU CHATEAU!',
  raceType: 'trail',
};
it('accepts rows independently, keeps original text and never treats missing ascent as zero', () => {
  const rows = pastedRows(
    'date,title,type,km,ascent\n2024-02-29,"Harbour, South",road,10.250,0\n2024-02-31,Wrong day,trail\nnot enough\n2024-03-01\tPark\troad\n2024-03-02,"unclosed,trail',
  ).map(validateInput);
  expect(rows[0]!.values).toMatchObject({
    title: 'Harbour, South',
    distanceMeters: 10250,
    ascentMeters: 0,
  });
  expect(rows[1]!.original).toContain('2024-02-31');
  expect(rows[1]!.invalid).toContain('date');
  expect(rows[2]!.invalid).toBeTruthy();
  expect(rows[3]!.values).not.toHaveProperty('distanceMeters');
  expect(rows[3]!.values).not.toHaveProperty('ascentMeters');
  expect(rows[4]!.invalid).toContain('quote');
  expect(() => pastedRows(Array(26).fill('2024-04-04,A,road').join('\n'))).toThrow('25');
  expect(
    validateInput(inputRow({ date: '2024-04-04', title: 'A', type: 'trail', stageTotal: 'yes' }))
      .values?.multiStageTotal,
  ).toBe(true);
});
it('rejects inappropriate source fields and accidental result creation', () => {
  for (const bad of [
    { sourceUrl: 'file:///tmp/x' },
    { sourceUrl: 'https://u:p@example.test/' },
    { date: '04/03/2024' },
    { raceType: 'cycling' },
    { officialSeconds: 31 },
    { distanceMeters: 0 },
    { activityId: 'invalid' },
    { title: '   ' },
  ]) {
    expect(pastRaceDraftSchema.safeParse({ ...draft, ...bad }).success).toBe(false);
  }
});
it('compares date, type, variant, stable references and prior links without merging a cycle race', () => {
  expect(compareRace(draft, event, undefined)?.certain).toBe(false);
  expect(
    compareRace({ ...draft, distanceMeters: undefined, variant: 'short' }, event, undefined)
      ?.certain,
  ).toBe(false);
  expect(compareRace({ ...draft, distanceMeters: undefined }, event, undefined)?.certain).toBe(
    true,
  );
  expect(compareRace(draft, { ...event, raceType: 'cycling' }, undefined)).toBeUndefined();
  expect(compareRace(draft, { ...event, title: 'Different name' }, undefined)?.certain).toBe(false);
  expect(
    compareRace(
      draft,
      { ...event, raceEdition: { series: 'Series', distanceMeters: 20000, variant: 'Long' } },
      undefined,
    )?.certain,
  ).toBe(false);
  expect(
    matchingIdentity(draft, {
      ...draft,
      draftRef: randomUUID(),
      title: 'Different',
      date: '2024-07-15',
      editionId: 'a 42',
    }),
  ).toContain('edition');
  expect(
    matchingIdentity(draft, {
      ...draft,
      draftRef: randomUUID(),
      title: 'Different',
      date: '2024-07-15',
      editionId: 'A-43',
    }),
  ).toBeUndefined();
  const id = randomUUID();
  expect(
    compareRace(
      { ...draft, activityId: id },
      { ...event, title: 'Changed', date: '2024-07-15' },
      id,
    )?.reason,
  ).toContain('already linked');
});
it('requires a common, nonempty provider for edition matches and cross-day course warnings', () => {
  const first = { ...draft, editionId: '2024' };
  const later = { ...first, date: '2024-09-11', title: 'Other run', draftRef: randomUUID() };
  for (const [a, b] of [
    [undefined, undefined],
    [undefined, draft.sourceUrl],
    [draft.sourceUrl, undefined],
    [draft.sourceUrl, 'https://different.test/results'],
  ]) {
    const left = { ...first, sourceUrl: a },
      right = { ...later, sourceUrl: b };
    expect(matchingIdentity(left, right)).toBeUndefined();
    expect(matchingIdentity(right, left)).toBeUndefined();
    const saved = {
      ...event,
      pastRace: {
        draftRef: left.draftRef,
        sourceUrl: a,
        editionId: '2024',
        distanceMeters: 10000,
        original: { date: left.date, title: left.title, raceType: left.raceType },
      },
    };
    expect(compareRace(right, saved, undefined)).toBeUndefined();
    expect(compareRace({ ...right, distanceMeters: 20000 }, saved, undefined)).toBeUndefined();
  }
  const sameHost = { ...later, sourceUrl: 'https://EXAMPLE.test/results/season' };
  expect(matchingIdentity(first, sameHost)).toBe('Same edition and source');
  expect(
    compareRace(
      { ...sameHost, distanceMeters: 20000 },
      {
        ...event,
        pastRace: {
          draftRef: first.draftRef,
          sourceUrl: first.sourceUrl,
          editionId: '2024',
          distanceMeters: 10000,
        },
      },
      undefined,
    )?.certain,
  ).toBe(false);
  expect(
    matchingIdentity(
      { ...first, sourceUrl: undefined },
      { ...first, sourceUrl: undefined, draftRef: randomUUID() },
    ),
  ).toMatch(/Same date/);
});
it('uses the shorter nominal distance for the same tolerance in both directions', () => {
  for (const delta of [199, 200, 201, 202]) {
    const other = { ...draft, distanceMeters: 10000 + delta, draftRef: randomUUID() };
    expect(!!matchingIdentity(draft, other)).toBe(delta <= 200);
    expect(matchingIdentity(draft, other)).toEqual(matchingIdentity(other, draft));
  }
});
it('explains midnight, distance discrepancy and warm-ups without asserting a match', () => {
  const a = {
    id: randomUUID(),
    title: 'Warm-up',
    localDate: draft.date,
    start: '00:05',
    sport: 'running',
    distanceMeters: 2100,
    ascentMeters: 0,
    durationSeconds: 750,
  };
  expect(recordingWarnings(draft, [a, { ...a, id: randomUUID() }]).join(' ')).toMatch(
    /Multiple recordings.*midnight.*warm-up.*distances/,
  );
});
