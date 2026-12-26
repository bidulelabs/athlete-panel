import {
  comparisonOptionsQuerySchema,
  comparisonOptionsSchema,
  comparisonVersion,
  historicalScope,
  raceComparisonPath,
  raceComparisonQuerySchema,
  raceComparisonResultSchema,
  type ComparisonOptions,
  type GrantScope,
  type RaceComparisonQuery,
  type RaceHistoryRow,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { AppError, assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { recordedMeasurements } from '../activity-records/public/server';
import { loadRecording } from './recording-coverage';
import { historyProjection, projectRaces } from './race-history';
import { comparisonResult, courseMatch, summaryPair, type RaceFacts } from './comparison-summary';
import { compareEfforts, measuredEffort, type Measured } from './comparison-sections';
import { routeIndex } from './comparison-overlap';
import { projectTraces } from './trace-projection';

type Access = { access: GrantScope; grantId: string } | null;
const deny =
  'A selected race is unavailable. Edit the comparison and choose races in the approved period.';
function authorize(agent: Access, ids: string[], q?: RaceComparisonQuery) {
  const history = agent ? (historicalScope(agent.access) ?? undefined) : undefined;
  const grant = history?.raceHistory;
  assert(
    !agent ||
      (!isPublicDemo() &&
        grant?.read &&
        ids.every((id) => grant.raceIds === 'all' || grant.raceIds.includes(id))),
    'forbidden',
    deny,
    403,
  );
  const recorded =
    !agent || !!(history?.categories.includes('activities') && grant?.raceAnalysis?.read);
  const splits = recorded && (!agent || !!grant?.raceAnalysis?.splits);
  const intervals = recorded && (!agent || !!grant?.raceAnalysis?.intervals);
  const detail =
    q?.detail ?? (splits ? 'splits' : intervals ? 'intervals' : recorded ? 'summary' : 'results');
  assert(
    detail === 'results' ||
      (detail === 'summary' ? recorded : detail === 'intervals' ? intervals : splits),
    'forbidden',
    'Choose a level of recording detail within the approved permissions.',
    403,
  );
  const sensors =
    !!q?.includeSensors &&
    (detail === 'splits' || detail === 'intervals') &&
    (!agent || !!(grant?.raceSensors?.read && grant.raceSensors[detail]));
  return {
    history,
    detail,
    sensors,
    hideActivities: detail === 'results',
    hideResults: q?.hideResults || (!!agent && !grant?.raceResults?.read),
    hideStructured: q?.hideStructured || (!!agent && !grant?.raceResults?.structured),
    hideManual: q?.hideManual || (!!agent && !history?.categories.includes('training')),
  };
}
type Projection = Awaited<ReturnType<typeof historyProjection>>;
function facts(row: RaceHistoryRow, p?: Projection): RaceFacts {
  const review = p?.access.raceResults ? p.facts.reviews.find((r) => r.eventId === row.id) : null;
  const { id, title, date, type, status, edition, recording, activityId, timeSource, timeSeconds } =
    row;
  return {
    id,
    title,
    date,
    type,
    status,
    edition,
    recording,
    activityId,
    timeSource,
    timeSeconds,
    official: row.result?.officialSeconds ?? null,
    reportedPartial: row.result?.partialDistanceMeters ?? null,
    revision: !p
      ? ''
      : digest(
          canonical({
            event: p.facts.events.find((e) => e.id === id)?.revision,
            review: review?.revision,
            link: p.access.activities ? p.linked.get(id)?.revision : undefined,
            activity: activityId
              ? (
                  p.recorded.find((a) => a.id === activityId) ??
                  p.facts.workouts.find((w) => w.id === activityId)
                )?.revision
              : undefined,
          }),
        ),
  };
}
function preview(
  r: RaceFacts,
  hasRoute: boolean,
  measured?: Measured,
): ComparisonOptions['selected'] {
  const { id, title, date, type, status, edition, recording, reportedPartial, official } = r;
  const totals = measured?.effort.totals;
  return {
    id,
    title,
    date,
    type,
    status,
    distanceMeters:
      edition?.distanceMeters ??
      recording?.distanceMeters ??
      reportedPartial ??
      totals?.distanceMeters ??
      null,
    distanceSource: edition
      ? 'edition'
      : recording?.distanceMeters != null
        ? recording.source
        : reportedPartial != null
          ? 'reported'
          : totals?.distanceMeters != null
            ? 'measured'
            : null,
    ascentMeters: recording?.ascentMeters ?? totals?.ascentMeters ?? null,
    available: [
      ...(official != null ? ['Official time'] : []),
      ...(r.timeSource === 'owner' ? ['Owner time'] : []),
      ...(recording ? [recording.source === 'watch' ? 'Watch summary' : 'Manual workout'] : []),
      ...(hasRoute ? ['Recorded route'] : []),
      ...(measured ? [measured.effort.format.toUpperCase()] : []),
    ],
  };
}

export async function comparisonOptions(tx: Transaction, body: unknown, agent: Access) {
  const { raceId, search, page = 1 } = comparisonOptionsQuerySchema.parse(body);
  const { history, hideActivities } = authorize(agent, [raceId]);
  const p = await historyProjection(tx, { hideActivities }, history);
  const rows = projectRaces(p.facts, p.recorded, p.access);
  const selected = rows.find((r) => r.id === raceId);
  assert(selected, 'forbidden', deny, 403);
  // The history projection supplies only summary hints. Check actual sample
  // availability for the visible page, without projecting any route or sensors.
  async function coverage(row: RaceHistoryRow, option: ComparisonOptions['selected']) {
    const link = p.linked.get(row.id);
    if (hideActivities || row.status === 'dns' || (!link?.sampleId && row.track !== 'recorded'))
      return false;
    try {
      const { recording } = await loadRecording(tx, { raceId: row.id }, agent?.access ?? null);
      const c = recording.coverage;
      if (!c?.timestampedSamples) return false;
      const n = c.series.elevation?.samples ?? 0;
      option.available.push(
        c.format.toUpperCase() + ' · ' + n + '/' + c.timestampedSamples + ' elevation samples',
      );
      return n > 1 && n >= c.timestampedSamples * 0.9 && !c.gaps && !c.missingTimestamps;
    } catch (error) {
      if (!(error instanceof AppError && error.status === 403)) throw error;
      return false;
    }
  }
  const first = facts(selected);
  const selectedChoice = preview(first, false);
  const hasTerrain = await coverage(selected, selectedChoice);
  const options = rows
    .filter(
      (r) => r.id !== raceId && (!search || r.title.toLowerCase().includes(search.toLowerCase())),
    )
    .map((row) => {
      const other = facts(row);
      const { match, reasons } = courseMatch(first, other);
      const score =
        (match === 'same course' ? 16 : 0) +
        (reasons.includes('Confirmed series') ? 8 : 0) +
        (match === 'broadly similar' ? 4 : 0) +
        (reasons.includes('Distances within 10%') ? 2 : 0);
      return { row, score, choice: { ...preview(other, false), reasons } };
    })
    .sort(
      (a, b) =>
        b.score - a.score ||
        b.choice.date.localeCompare(a.choice.date) ||
        a.choice.id.localeCompare(b.choice.id),
    );
  const visible = options.slice((page - 1) * 20, page * 20);
  for (const o of visible) {
    if ((await coverage(o.row, o.choice)) && hasTerrain) {
      o.choice.reasons.push('Both have at least 90% elevation coverage without timing gaps');
      o.score++;
    }
  }
  return comparisonOptionsSchema.parse({
    selected: selectedChoice,
    options: visible.sort((a, b) => b.score - a.score).map((o) => o.choice),
    pages: Math.ceil(options.length / 20),
  });
}

async function measurements(
  tx: Transaction,
  races: RaceFacts[],
  agent: Access,
  detail: RaceComparisonQuery['detail'],
  sensors: boolean,
) {
  const result = new Map<string, Measured>();
  if (detail === 'results') return result;
  // Validate the entire selection, including overnight, manual and recording
  // gates, before reading any sample stream or calculating a single split.
  const permitted = [];
  for (const race of races)
    if (race.status !== 'dns')
      permitted.push(await loadRecording(tx, { raceId: race.id }, agent?.access ?? null));
  if (detail === 'summary') return result;
  for (const { recording, id } of permitted) {
    if (!id || recording.status !== 'recorded') continue;
    if (detail === 'intervals') delete recording.splitAccess;
    const data = await recordedMeasurements(tx, id);
    if (!data) continue;
    if (!sensors)
      for (const sample of data.samples) {
        sample[5] = null;
        sample[6] = null;
      }
    const trace = { recording, ...projectTraces(data) };
    const effort = measuredEffort(trace, sensors);
    if (!effort) continue;
    const race = races.find((r) => r.id === recording.raceId)!;
    const expected = race.edition?.distanceMeters ?? race.recording?.distanceMeters;
    if (
      expected &&
      effort.totals.distanceMeters != null &&
      Math.abs(expected - effort.totals.distanceMeters) > 0.05 * expected
    ) {
      effort.partial = true;
      effort.within = effort.within.filter((c) => c.method !== 'distance');
      effort.exclusions.push(
        'Measured distance differs by more than 5% from the course or summary. Whole-recording timing is excluded.',
      );
    }
    result.set(recording.raceId, {
      effort,
      index: routeIndex(trace),
      key: digest(JSON.stringify(data.samples.map((s) => s.slice(0, 5)))),
    });
  }
  return result;
}

export async function readRaceComparison(tx: Transaction, body: unknown, agent: Access) {
  const requested = raceComparisonQuerySchema.parse(body);
  const { raceIds, baselineId, metric } = requested;
  const { history, detail, sensors, hideActivities, hideResults, hideStructured, hideManual } =
    authorize(agent, raceIds, requested);
  const query: RaceComparisonQuery = {
    raceIds,
    baselineId,
    metric,
    detail,
    ...(sensors && { includeSensors: true }),
    ...(hideResults && { hideResults: true }),
    ...(hideStructured && { hideStructured: true }),
    ...(hideManual && { hideManual: true }),
  };
  const p = await historyProjection(
    tx,
    { raceIds, hideActivities, hideResults, hideStructured, hideManual },
    history,
  );
  assert(
    raceIds.every((id) => p.facts.events.some((e) => e.id === id)),
    'forbidden',
    deny,
    403,
  );
  const rows = projectRaces(p.facts, p.recorded, p.access);
  const races = raceIds.map((id) =>
    facts(
      rows.find((r) => r.id === id)!,
      p,
    ),
  );
  const recordings = await measurements(tx, races, agent, detail, sensors);
  const base = races.find((r) => r.id === baselineId)!;
  const pairs = races
    .filter((r) => r !== base)
    .map((r) => {
      const pair = summaryPair(base, r);
      compareEfforts(pair, recordings.get(base.id), recordings.get(r.id));
      pair.rows = pair.rows.filter(
        (row) =>
          !(hideStructured && ['official', 'partial'].includes(row.metric)) &&
          !(hideResults && ['owner', 'course'].includes(row.metric)) &&
          !(hideActivities && row.metric === 'watch'),
      );
      return pair;
    });
  const result = comparisonResult(races, baselineId, metric, pairs);
  const views = races.map((r) => {
    const measured = recordings.get(r.id);
    const source = result.sources.find((s) => s.id === r.id)!;
    if (measured)
      source.coverage =
        r.status +
        ' · ' +
        (measured.effort.partial ? 'partial timing' : 'measured timing') +
        ' · ' +
        measured.effort.pauseBasis +
        ' stops';
    return {
      ...preview(r, rows.find((row) => row.id === r.id)?.track === 'recorded', measured),
      effort: measured?.effort,
    };
  });
  const evidence = {
    version: comparisonVersion,
    query,
    digest: digest(canonical({ grant: agent?.grantId, scope: history, query, result, views })),
  };
  return raceComparisonResultSchema.parse({
    result,
    races: views,
    evidence,
    ownerPath: raceComparisonPath(query),
    method: [
      'Signed change is the selected race minus baseline. Negative times and pace mean faster over equal distances. Percentages use a nonzero baseline.',
      'Only confirmed series, variant, type and distance establish the same course. Recording times include stops. Missing time stays unexplained.',
      'With GPS, require a unique forward match throughout the section at 25 m intervals. Without paired GPS, use equivalent bounds only on a confirmed course with complete distance.',
      'Early vs late compares the first sustained slope with the last eligible one in the same grade band, within 2 percentage points and a 4:3 length ratio. Up to three alternatives follow.',
      'Early and late efforts use the shorter length from both starts. Grade alone cannot establish equal difficulty. Changes do not establish fatigue, fitness or conditions.',
    ],
  });
}
