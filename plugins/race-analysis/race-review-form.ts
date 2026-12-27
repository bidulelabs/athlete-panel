import { publishedFields, resultFields, type RaceReview } from '@athlete-panel/contracts';
import { sameReportedAnswer } from '../training/public/shared';
import { cutoffFromForm } from './race-plan-form';
import { reachableStations, type PlannedRace } from './race-review';

type Outcome = NonNullable<RaceReview['outcome']>;
type StationEntry = RaceReview['stations'][number];
type FuelingEntry = RaceReview['fueling'][number];
export type Lesson = RaceReview['lessons'][number];

export type ResultValues = Pick<
  RaceReview,
  | 'activity'
  | 'outcome'
  | 'outcomeStationId'
  | 'startedAt'
  | 'finishedAt'
  | 'stations'
  | 'fueling'
  | 'extraFluidMillilitres'
  | 'stomach'
  | 'extraFuel'
  | keyof typeof resultFields
  | 'limiters'
  | 'limiterNote'
  | 'perceivedEffort'
  | 'satisfaction'
  | 'explanation'
>;
export type RaceReviewValues = Partial<ResultValues>;
export type ResultChange = { values: RaceReviewValues } | { conflict: string };

const scalarFields = [
  'extraFluidMillilitres',
  'stomach',
  'extraFuel',
  'activity',
  'outcome',
  'outcomeStationId',
  'startedAt',
  'finishedAt',
  ...(Object.keys(publishedFields) as (keyof typeof publishedFields)[]),
  'officialSeconds',
  'overallRank',
  'categoryRank',
  'overallFieldSize',
  'categoryFieldSize',
  'partialDistanceMeters',
  'resultsUrl',
  'limiters',
  'limiterNote',
  'perceivedEffort',
  'satisfaction',
  'explanation',
] as const;
const outcomesWithStation: Array<Outcome | null> = ['stoppedAtStation', 'missedCutoff'];

const sameValue = (left: unknown, right: unknown) => JSON.stringify(left) === JSON.stringify(right);
const typedNumber = (typed: FormDataEntryValue | undefined) =>
  typed === undefined || typed === '' ? null : Number(typed);

export function resultFromForm(
  form: FormData,
  planned: PlannedRace | null,
  chosenActivity: (id: string) => RaceReview['activity'],
  metersPerUnit = 1000,
): ResultValues {
  const outcome = (String(form.get('outcome')) || null) as Outcome | null;
  const arrivalDays = form.getAll('stationArrivalDay');
  const arrivalTimes = form.getAll('stationArrivalTime');
  const stopMinutes = form.getAll('stopMinutes');
  const taken = form.getAll('takenServings');
  const fuelName = String(form.get('fuelName') ?? '').trim();
  const rawTime = String(form.get('officialSeconds') ?? '').trim();
  const parts = /^(\d+):([0-5]\d):([0-5]\d)$/.exec(rawTime);
  const number = (field: string) => typedNumber(form.get(field) ?? undefined);
  const partial = number('partialDistanceMeters');
  return {
    ...Object.fromEntries(
      Object.keys(publishedFields)
        .filter((k) => form.has(k))
        .map((k) => [
          k,
          ['genderLabel', 'categoryLabel', 'scoreProvider', 'distanceClass'].includes(k)
            ? String(form.get(k) ?? '').trim() || null
            : number(k),
        ]),
    ),
    ...(form.has('extraFluidMillilitres') && {
      extraFluidMillilitres: number('extraFluidMillilitres'),
      stomach: (form.get('stomach') || null) as RaceReview['stomach'],
      extraFuel: fuelName
        ? {
            productName: fuelName,
            carbohydrateGrams: number('extraCarbs'),
            fluidMillilitres: number('extraFluid'),
            sodiumMilligrams: number('extraSodium'),
            takenServings: number('extraServings'),
          }
        : null,
    }),
    officialSeconds: !rawTime
      ? null
      : parts
        ? Number(parts[1]) * 3600 + Number(parts[2]) * 60 + Number(parts[3])
        : NaN,
    overallRank: number('overallRank'),
    categoryRank: number('categoryRank'),
    overallFieldSize: number('overallFieldSize'),
    categoryFieldSize: number('categoryFieldSize'),
    satisfaction: number('satisfaction'),
    perceivedEffort: number('perceivedEffort'),
    partialDistanceMeters: partial == null ? null : partial * metersPerUnit,
    resultsUrl: String(form.get('resultsUrl') ?? '').trim() || null,
    activity: chosenActivity(String(form.get('activity'))),
    outcome,
    outcomeStationId: outcomesWithStation.includes(outcome)
      ? String(form.get('outcomeStationId')) || null
      : null,
    startedAt: String(form.get('startedAt')) || null,
    finishedAt: outcome === 'finished' ? cutoffFromForm(form, 'finishedAt') : null,
    stations: (planned ? reachableStations(planned) : []).map((station, index) => ({
      stationId: station.id,
      arrivedAt: arrivalTimes[index]
        ? { dayOffset: Number(arrivalDays[index]), time: String(arrivalTimes[index]) }
        : null,
      stopSeconds: stopMinutes[index] === '' ? null : Math.round(Number(stopMinutes[index]) * 60),
    })),
    fueling: (planned?.fueling ?? []).map((line, index) => ({
      fuelingId: line.id,
      takenServings: typedNumber(taken[index]),
    })),
    explanation: String(form.get('explanation')).trim(),
  };
}

function mergeLines<Line extends StationEntry | FuelingEntry | Lesson>(
  orderedIds: string[],
  idOf: (line: Line) => string,
  isEmpty: (line: Line) => boolean,
  blank: (id: string) => Line,
  lines: { opened: Line[]; edited: Line[]; saved: Line[] },
): { merged: Line[]; conflict: string | null } {
  const lineOf = (from: Line[], id: string) => from.find((line) => idOf(line) === id) ?? blank(id);
  const merged: Line[] = [];
  for (const id of orderedIds) {
    const [opened, edited, saved] = [lines.opened, lines.edited, lines.saved].map((from) =>
      lineOf(from, id),
    ) as [Line, Line, Line];
    const touched = !sameValue(edited, opened);
    const changedElsewhere = !sameValue(saved, opened);
    if (touched && changedElsewhere && !sameValue(saved, edited)) return { merged, conflict: id };
    const kept = touched ? edited : saved;
    if (!isEmpty(kept)) merged.push(kept);
  }
  return { merged, conflict: null };
}

export function changedResult(
  opened: RaceReview,
  edited: ResultValues,
  saved: RaceReview,
): ResultChange {
  const values: RaceReviewValues = {};
  for (const field of scalarFields) {
    if (edited[field] === undefined) continue;
    // Converting display units back to metres can introduce floating-point noise.
    if (
      field === 'partialDistanceMeters' &&
      edited[field] != null &&
      opened[field] != null &&
      Math.abs(edited[field] - opened[field]) < 1e-8
    )
      continue;
    const sameField = (left: ResultValues, right: ResultValues) =>
      field === 'limiters'
        ? sameReportedAnswer(left.limiters, right.limiters)
        : sameValue(left[field] ?? null, right[field] ?? null);
    if (sameField(edited, opened) || sameField(edited, saved)) continue;
    if (!sameField(saved, opened)) return { conflict: 'The result changed in another tab.' };
    (values as Record<string, unknown>)[field] = edited[field];
  }
  const stationIds = (opened.planned?.stations ?? []).map((station) => station.id);
  const stations = mergeLines<StationEntry>(
    stationIds,
    (line) => line.stationId,
    (line) => line.arrivedAt === null && line.stopSeconds === null,
    (stationId) => ({ stationId, arrivedAt: null, stopSeconds: null }),
    { opened: opened.stations, edited: edited.stations, saved: saved.stations },
  );
  const fueling = mergeLines<FuelingEntry>(
    (opened.planned?.fueling ?? []).map((line) => line.id),
    (line) => line.fuelingId,
    (line) => line.takenServings === null,
    (fuelingId) => ({ fuelingId, takenServings: null }),
    { opened: opened.fueling, edited: edited.fueling, saved: saved.fueling },
  );
  if (stations.conflict || fueling.conflict) return { conflict: 'A line changed in another tab.' };
  if (!sameValue(stations.merged, saved.stations)) values.stations = stations.merged;
  if (!sameValue(fueling.merged, saved.fueling)) values.fueling = fueling.merged;
  return { values };
}

export function changedLessons(
  opened: Lesson[],
  edited: Lesson[],
  saved: Lesson[],
): { lessons: Lesson[] } | { conflict: string } {
  if (edited.some((lesson) => lesson.text === ''))
    return { conflict: 'A lesson cannot be empty. Use Delete to remove it.' };
  const orderedIds = [...new Set([...saved, ...opened, ...edited].map((lesson) => lesson.id))];
  const { merged, conflict } = mergeLines<Lesson>(
    orderedIds,
    (lesson) => lesson.id,
    (lesson) => lesson.text === '',
    (id) => ({ id, kind: 'repeat', text: '' }),
    { opened, edited, saved },
  );
  return conflict ? { conflict: 'A lesson changed in another tab.' } : { lessons: merged };
}
