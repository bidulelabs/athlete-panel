import { describe, expect, it } from 'vitest';
import { raceReviewSchema, type RaceReview } from '@athlete-panel/contracts';
import { refreshedDraftPlan, showReviewFueling } from '../../plugins/race-analysis/race-review';
import {
  changedLessons,
  changedResult,
  resultFromForm,
} from '../../plugins/race-analysis/race-review-form';

const id = (number: number) => `00000000-0000-4000-8000-${String(number).padStart(12, '0')}`;
const [pins, combe, beyond, gel, drink] = [id(1), id(2), id(3), id(4), id(5)];
const plannedStation = (stationId: string, name: string, beyondCourse = false) => ({
  id: stationId,
  name,
  distanceMeters: 9000,
  cutoff: null,
  stopSeconds: 300,
  beyondCourse,
  arrival: beyondCourse ? null : { seconds: 30000, lowSeconds: 29000, highSeconds: 31000 },
});
const planned = {
  frozenAt: '2026-08-30T08:00:00.000Z',
  planRevision: 1,
  courseId: id(9),
  startTime: '07:00',
  finishCutoff: null,
  effortPercent: 0,
  weatherPercent: 0,
  estimate: { seconds: 6000, lowSeconds: 4800, highSeconds: 7200 },
  finish: { seconds: 40000, lowSeconds: 39000, highSeconds: 41000 },
  stations: [
    plannedStation(pins, 'Synthetic Pins'),
    plannedStation(combe, 'Synthetic Combe'),
    plannedStation(beyond, 'Synthetic Beyond', true),
  ],
  fueling: [
    {
      id: gel,
      productName: 'Synthetic gel',
      carbohydrateGrams: 25,
      fluidMillilitres: null,
      plannedServings: 9,
    },
    {
      id: drink,
      productName: 'Synthetic drink',
      carbohydrateGrams: 20,
      fluidMillilitres: 500,
      plannedServings: 6,
    },
  ],
};
it('refreshes forecast quantities while retaining draft product identities only for a compatible plan', () => {
  const updated = {
    ...planned,
    frozenAt: '2026-08-30T08:03:00.000Z',
    fueling: planned.fueling.map((line, i) => ({ ...line, id: id(90 + i), plannedServings: 7 })),
  };
  expect(refreshedDraftPlan(planned, updated)).toEqual({
    ...updated,
    fueling: planned.fueling.map((line) => ({ ...line, plannedServings: 7 })),
  });
  for (const changed of [
    { ...updated, courseId: id(88) },
    { ...updated, planRevision: 2 },
    { ...updated, fueling: [...updated.fueling].reverse() },
    { ...updated, stations: updated.stations.slice(1) },
    null,
  ])
    expect(refreshedDraftPlan(planned, changed)).toBeUndefined();
  expect(refreshedDraftPlan(null, updated)).toBeUndefined();
  expect(refreshedDraftPlan(null, null)).toBeNull();
});
const arrival = (time: string) => ({ dayOffset: 0, time });
const review = (values: Record<string, unknown> = {}): RaceReview =>
  raceReviewSchema.parse({
    id: id(20),
    revision: 1,
    eventId: id(21),
    raceDate: '2026-08-29',
    timezone: 'Europe/Paris',
    planned,
    activity: null,
    outcome: null,
    outcomeStationId: null,
    startedAt: null,
    finishedAt: null,
    stations: [],
    fueling: [],
    explanation: '',
    lessons: [],
    ...values,
  });
const formOf = (entries: Array<[string, string]>) => {
  const form = new FormData();
  for (const [name, value] of entries) form.append(name, value);
  return form;
};
const blankForm = (changes: Array<[string, string]> = []) => {
  const entries: Array<[string, string]> = [
    ['outcome', ''],
    ['activity', ''],
    ['startedAt', ''],
    ['stationArrivalDay', '0'],
    ['stationArrivalTime', ''],
    ['stopMinutes', ''],
    ['stationArrivalDay', '0'],
    ['stationArrivalTime', ''],
    ['stopMinutes', ''],
    ['takenServings', ''],
    ['takenServings', ''],
    ['explanation', ''],
  ];
  for (const [name, value] of changes) {
    const existing = entries.find(([entryName]) => entryName === name);
    if (existing) existing[1] = value;
    else entries.push([name, value]);
  }
  return formOf(entries);
};
const noActivity = () => null;
const typed = (opened: RaceReview, form: FormData) =>
  resultFromForm(form, opened.planned, noActivity);

it('shows reported or planned fueling only for reviews eligible for intake comparison', () => {
  expect(showReviewFueling(review())).toBe(true);
  expect(showReviewFueling(review({ outcome: 'didNotStart' }))).toBe(false);
  expect(showReviewFueling(review({ planned: null }))).toBe(false);
  expect(showReviewFueling(review({ planned: null, extraFluidMillilitres: 0 }))).toBe(true);
  expect(
    showReviewFueling(review({ planned: null, stomach: 'poor', outcome: 'didNotStart' })),
  ).toBe(false);
});

it('trims an optional unplanned product name before testing for a reported product', () => {
  const entry = (name: string) =>
    typed(
      review(),
      blankForm([
        ['extraFluidMillilitres', '0'],
        ['fuelName', name],
        ['extraServings', '0'],
      ]),
    );
  expect(entry('   ')).toMatchObject({ extraFuel: null, extraFluidMillilitres: 0 });
  expect(entry('  Citrus  ').extraFuel).toMatchObject({ productName: 'Citrus', takenServings: 0 });
});
const stationLine = (
  stationId: string,
  time: string | null,
  stopSeconds: number | null = null,
) => ({
  stationId,
  arrivedAt: time === null ? null : arrival(time),
  stopSeconds,
});

describe('reading the result form', () => {
  it('preserves fractional metres in an untouched partial distance when editing another field', () => {
    const opened = review({ outcome: 'didNotFinish', partialDistanceMeters: 5142.25 });
    const form = blankForm([
      ['outcome', 'didNotFinish'],
      ['partialDistanceMeters', String(5142.25 / 1609.344)],
      ['satisfaction', '0'],
    ]);
    const edited = resultFromForm(form, opened.planned, noActivity, 1609.344);
    expect(changedResult(opened, edited, opened)).toEqual({ values: { satisfaction: 0 } });
  });

  it('lists only the stations on the course, in plan order, and keeps empty fields unknown', () => {
    const edited = typed(review(), blankForm());
    expect(edited.stations.map((line) => line.stationId)).toEqual([pins, combe]);
    expect(edited.stations[0]).toEqual({ stationId: pins, arrivedAt: null, stopSeconds: null });
    expect(edited.fueling.map((line) => line.takenServings)).toEqual([null, null]);
    expect(edited).toMatchObject({ outcome: null, startedAt: null, finishedAt: null });
  });

  it('reads times, minutes and half servings, and zero stays zero', () => {
    const form = formOf([
      ['outcome', 'finished'],
      ['activity', ''],
      ['startedAt', '07:05'],
      ['finishedAtDay', '1'],
      ['finishedAtTime', '00:10'],
      ['stationArrivalDay', '0'],
      ['stationArrivalTime', '08:04'],
      ['stopMinutes', '0'],
      ['stationArrivalDay', '0'],
      ['stationArrivalTime', ''],
      ['stopMinutes', ''],
      ['takenServings', '4.5'],
      ['takenServings', '0'],
      ['explanation', '  Hot.  '],
    ]);
    const edited = typed(review(), form);
    expect(edited.finishedAt).toEqual({ dayOffset: 1, time: '00:10' });
    expect(edited.stations[0]).toEqual({
      stationId: pins,
      arrivedAt: arrival('08:04'),
      stopSeconds: 0,
    });
    expect(edited.fueling.map((line) => line.takenServings)).toEqual([4.5, 0]);
    expect(edited).toMatchObject({ startedAt: '07:05', explanation: 'Hot.' });
  });

  it('drops the finish time and the station unless the outcome needs them', () => {
    const form = blankForm([
      ['outcome', 'stoppedAtStation'],
      ['outcomeStationId', combe],
      ['finishedAtDay', '0'],
      ['finishedAtTime', '13:00'],
    ]);
    const edited = typed(review(), form);
    expect(edited).toMatchObject({
      outcome: 'stoppedAtStation',
      outcomeStationId: combe,
      finishedAt: null,
    });
    const finished = typed(
      review(),
      blankForm([
        ['outcome', 'finished'],
        ['outcomeStationId', combe],
      ]),
    );
    expect(finished.outcomeStationId).toBeNull();
  });
});

describe('changes to save', () => {
  it('sends nothing when nothing was touched', () => {
    const saved = review({ stations: [stationLine(pins, '08:04', 120)], explanation: 'Hot.' });
    const unchanged = typed(
      saved,
      blankForm([
        ['explanation', 'Hot.'],
        ['stationArrivalTime', '08:04'],
        ['stopMinutes', '2'],
      ]),
    );
    expect(changedResult(saved, unchanged, saved)).toEqual({ values: {} });
  });

  it('leaves the start unknown when the planned start was not typed in', () => {
    const saved = review();
    expect(saved.planned!.startTime).toBe('07:00');
    const edited = typed(saved, blankForm([['explanation', 'Hot.']]));
    expect(edited.startedAt).toBeNull();
    expect(changedResult(saved, edited, saved)).toEqual({ values: { explanation: 'Hot.' } });
  });

  it('keeps a stop of 90 seconds when only the explanation changes', () => {
    const saved = review({ stations: [stationLine(pins, '08:04', 90)] });
    const form = blankForm([
      ['stationArrivalTime', '08:04'],
      ['stopMinutes', String(90 / 60)],
      ['explanation', 'Hot.'],
    ]);
    const edited = typed(saved, form);
    expect(edited.stations[0]!.stopSeconds).toBe(90);
    expect(changedResult(saved, edited, saved)).toEqual({ values: { explanation: 'Hot.' } });
  });

  it('keeps saved factors when the same choices are reordered in the draft', () => {
    const opened = review({ limiters: ['legs', 'heat'] });
    const edited = review({ limiters: ['heat', 'legs'], satisfaction: 6 });
    expect(changedResult(opened, edited, opened)).toEqual({ values: { satisfaction: 6 } });
    expect(changedResult(opened, edited, review({ limiters: 'unknown' }))).toEqual({
      values: { satisfaction: 6 },
    });
  });

  it('sends only the touched fields', () => {
    const saved = review();
    const edited = { ...typed(saved, blankForm()), startedAt: '07:03', explanation: 'Hot.' };
    expect(changedResult(saved, edited, saved)).toEqual({
      values: { startedAt: '07:03', explanation: 'Hot.' },
    });
  });

  it('sends null, not zero, for a field that was emptied', () => {
    const saved = review({ startedAt: '07:00', stations: [stationLine(pins, '08:04', 300)] });
    const edited = {
      ...typed(saved, blankForm()),
      startedAt: null,
    };
    expect(changedResult(saved, edited, saved)).toEqual({
      values: { startedAt: null, stations: [] },
    });
  });

  it('keeps the saved version of an untouched line that changed elsewhere', () => {
    const opened = review({ stations: [stationLine(pins, '08:04')] });
    const saved = review({
      revision: 2,
      stations: [stationLine(pins, '08:04'), stationLine(combe, '09:50', 600)],
    });
    const edited = {
      ...typed(opened, blankForm()),
      stations: [stationLine(pins, '08:09'), stationLine(combe, null)],
    };
    expect(changedResult(opened, edited, saved)).toEqual({
      values: { stations: [stationLine(pins, '08:09'), stationLine(combe, '09:50', 600)] },
    });
  });

  it('refuses a touched line that changed elsewhere, and keeps the other lines out of it', () => {
    const opened = review({ stations: [stationLine(pins, '08:04')] });
    const saved = review({ revision: 2, stations: [stationLine(pins, '08:20')] });
    const edited = {
      ...typed(opened, blankForm()),
      stations: [stationLine(pins, '08:09'), stationLine(combe, null)],
    };
    expect(changedResult(opened, edited, saved)).toEqual({
      conflict: 'A line changed in another tab.',
    });
  });

  it('accepts a touched line that someone else saved with the same value', () => {
    const opened = review();
    const saved = review({ revision: 2, stations: [stationLine(pins, '08:09')] });
    const edited = {
      ...typed(opened, blankForm()),
      stations: [stationLine(pins, '08:09'), stationLine(combe, null)],
    };
    expect(changedResult(opened, edited, saved)).toEqual({ values: {} });
  });

  it('refuses a touched fueling line that changed elsewhere, and keeps an untouched one', () => {
    const opened = review({ fueling: [{ fuelingId: gel, takenServings: 3 }] });
    const savedElsewhere = review({
      revision: 2,
      fueling: [
        { fuelingId: gel, takenServings: 3 },
        { fuelingId: drink, takenServings: 2 },
      ],
    });
    const touchedGel = {
      ...typed(opened, blankForm()),
      fueling: [
        { fuelingId: gel, takenServings: 5 },
        { fuelingId: drink, takenServings: null },
      ],
    };
    expect(changedResult(opened, touchedGel, savedElsewhere)).toEqual({
      values: {
        fueling: [
          { fuelingId: gel, takenServings: 5 },
          { fuelingId: drink, takenServings: 2 },
        ],
      },
    });
    const gelChangedElsewhere = review({
      revision: 2,
      fueling: [{ fuelingId: gel, takenServings: 4 }],
    });
    expect(changedResult(opened, touchedGel, gelChangedElsewhere)).toEqual({
      conflict: 'A line changed in another tab.',
    });
  });

  it('accepts a touched field that someone else saved with the same value, and sends nothing for it', () => {
    const opened = review();
    const saved = review({ revision: 2, outcome: 'finished' });
    const edited = { ...typed(opened, blankForm()), outcome: 'finished' as const };
    expect(changedResult(opened, edited, saved)).toEqual({ values: {} });
  });

  it('refuses a touched field that changed elsewhere, and keeps an untouched one from the saved version', () => {
    const opened = review({ explanation: 'Hot.' });
    const saved = review({ revision: 2, explanation: 'Hot and dry.', startedAt: '07:02' });
    const touchedExplanation = { ...typed(opened, blankForm()), explanation: 'Very hot.' };
    expect(changedResult(opened, touchedExplanation, saved)).toEqual({
      conflict: 'The result changed in another tab.',
    });
    const touchedStart = { ...typed(opened, blankForm()), explanation: 'Hot.', startedAt: '07:03' };
    expect(changedResult(opened, touchedStart, saved)).toEqual({
      conflict: 'The result changed in another tab.',
    });
    const untouchedStart = { ...typed(opened, blankForm()), explanation: 'Hot.', startedAt: null };
    expect(changedResult(opened, untouchedStart, saved)).toEqual({ values: {} });
  });
});

describe('merging lessons by id', () => {
  const lesson = (number: number, text: string, kind: 'repeat' | 'change' = 'repeat') => ({
    id: id(100 + number),
    kind,
    text,
  });
  const [first, second, third] = [
    lesson(1, 'Start easy'),
    lesson(2, 'More water'),
    lesson(3, 'Poles'),
  ];

  it('keeps a lesson added elsewhere when another one is edited', () => {
    const edited = { ...first, text: 'Start very easy' };
    expect(changedLessons([first], [edited], [first, second])).toEqual({
      lessons: [edited, second],
    });
  });

  it('keeps the saved version of a lesson that was not touched', () => {
    const savedElsewhere = { ...first, text: 'Start at plan pace' };
    expect(
      changedLessons(
        [first, second],
        [first, { ...second, text: 'Drink' }],
        [savedElsewhere, second],
      ),
    ).toEqual({
      lessons: [savedElsewhere, { ...second, text: 'Drink' }],
    });
  });

  it('refuses a touched lesson that was changed elsewhere to another text', () => {
    const savedElsewhere = { ...first, text: 'Start at plan pace' };
    expect(
      changedLessons([first], [{ ...first, text: 'Start very easy' }], [savedElsewhere]),
    ).toEqual({ conflict: 'A lesson changed in another tab.' });
  });

  it('accepts a touched lesson that was changed elsewhere to the same text', () => {
    const same = { ...first, text: 'Start very easy' };
    expect(changedLessons([first], [same], [same])).toEqual({ lessons: [same] });
  });

  it('refuses to edit a lesson deleted elsewhere', () => {
    expect(changedLessons([first], [{ ...first, text: 'Edited' }], [])).toEqual({
      conflict: 'A lesson changed in another tab.',
    });
  });

  it('deletes only the chosen lesson, and a lesson deleted elsewhere stays deleted', () => {
    expect(changedLessons([first, second, third], [first, third], [first, second, third])).toEqual({
      lessons: [first, third],
    });
    expect(changedLessons([first, second], [first], [first])).toEqual({ lessons: [first] });
  });

  it('refuses to delete a lesson changed elsewhere', () => {
    expect(changedLessons([first], [], [{ ...first, text: 'Changed elsewhere' }])).toEqual({
      conflict: 'A lesson changed in another tab.',
    });
  });

  it('refuses an edited lesson with no text instead of dropping it', () => {
    expect(changedLessons([first], [{ ...first, text: '' }], [first])).toEqual({
      conflict: 'A lesson cannot be empty. Use Delete to remove it.',
    });
    expect(
      changedLessons([first, second], [first, { ...second, text: '' }], [first, second]),
    ).toHaveProperty('conflict');
  });

  it('adds a lesson at the end of the saved ones', () => {
    expect(changedLessons([first], [first, third], [first, second])).toEqual({
      lessons: [first, second, third],
    });
  });
});
