import {
  raceHistoryQuerySchema,
  raceHistoryResultSchema,
  raceHistoryPath,
  type HistoryScope,
  type RaceHistoryRow,
  type RaceHistoryResult,
  type RaceHistoryQuery,
  type Activity,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { loadProfile } from '../../instance/services';

import { raceHistoryFacts } from '../training/public/server';
import {
  countLimitations,
  linkedWorkoutReport,
  formatDateInTimeZone,
  todayInTimeZone,
  reviewedRaceSeconds,
  raceStatus,
  resultSummary,
} from '../training/public/shared';
import { visibleRaceActivities } from '../activity-records/public/server';

type Access = RaceHistoryResult['access'];
type Facts = Awaited<ReturnType<typeof raceHistoryFacts>>;
const normalize = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
const titleKey = (s: string) =>
  normalize(s)
    .replace(/\b(?:19|20)\d\d\b/g, '')
    .replace(/ +/g, ' ')
    .trim();

export function projectRaces(
  facts: Facts,
  activities: Activity[],
  access: Access,
  feedbackAccess?: { notes: boolean; workout: boolean },
): RaceHistoryRow[] {
  return projectRaceClocks(facts, activities, access, feedbackAccess).rows;
}

// History displays the preferred clock. Keep each independently entered elapsed
// time available to comparison without extending the serialized history rows.
export function projectRaceClocks(
  facts: Facts,
  activities: Activity[],
  access: Access,
  feedbackAccess?: { notes: boolean; workout: boolean },
) {
  const ownerSeconds = new Map<string, number>();
  const links = new Map(facts.links.map((l) => [l.eventId, l]));
  const reviews = new Map(facts.reviews.map((r) => [r.eventId, r]));
  const recordings = new Map(activities.map((a) => [a.id, a]));
  const workouts = new Map(facts.workouts.map((w) => [w.id, w]));
  const rows = facts.events.map((event): RaceHistoryRow => {
    const { id, title, date } = event;
    const candidate = reviews.get(id);
    const review = candidate?.raceDate === date ? candidate : undefined;
    const status = raceStatus(review);
    const link = links.get(id);
    // An explicit unlink supersedes the older snapshot in a review.
    const permitted = access.activities && (link?.provider !== 'manual' || access.manual);
    const activityId = permitted ? (link ? link.activityId : (review?.activity?.id ?? null)) : null;
    const activity = activityId ? recordings.get(activityId) : null;
    const done =
      activityId && access.manual && link?.provider === 'manual'
        ? workouts.get(activityId)?.completion
        : null;
    const manual =
      done?.source === 'manual' && done.performedDate === date && done.status !== 'skipped'
        ? done
        : null;
    // A watch can report both an active timer and total elapsed time. Use
    // the latter consistently for the watch row, pace and official comparison.
    const watch =
      activity?.localDate === date
        ? { ...activity, durationSeconds: activity.elapsedSeconds ?? activity.durationSeconds }
        : null;
    const snapshot =
      !link &&
      !activity &&
      activityId &&
      review?.activity?.id === activityId &&
      formatDateInTimeZone(new Date(review.activity.startedAt), review.timezone) === date
        ? review.activity
        : null;
    const source = manual ?? watch ?? snapshot;
    const measured = status === 'dns' ? null : source;
    const result = access.structured
      ? resultSummary(review, access.published, event.resultDesignation)
      : undefined;
    const distanceMeters =
      status === 'dns' ? null : (measured?.distanceMeters ?? result?.partialDistanceMeters ?? null);
    const ascentMeters = measured
      ? (('elevationMeters' in measured
          ? measured.elevationMeters
          : measured.elevationGainMeters) ?? null)
      : null;
    const elapsed = access.raceResults ? reviewedRaceSeconds(review) : null;
    if (elapsed !== null) ownerSeconds.set(id, elapsed);
    const timeSeconds = result?.officialSeconds ?? elapsed ?? measured?.durationSeconds ?? null;
    const timeSource =
      timeSeconds === null
        ? null
        : result?.officialSeconds != null
          ? 'official'
          : elapsed !== null
            ? 'owner'
            : manual
              ? 'manual'
              : 'watch';
    const recorded = status === 'dns' ? null : (watch ?? snapshot);
    const pace =
      measured?.durationSeconds != null && measured.distanceMeters
        ? (measured.durationSeconds * 1000) / measured.distanceMeters
        : null;
    return {
      ...(result && {
        result: {
          ...result,
          ...(recorded && {
            watch: {
              startedAt: recorded.startedAt,
              durationSeconds: recorded.durationSeconds,
              distanceMeters: recorded.distanceMeters,
              ascentMeters,
              paceSecondsPerKm: pace,
              averageHeartRate:
                'averageHeartRateBpm' in recorded
                  ? recorded.averageHeartRateBpm
                  : recorded.averageHeartRate,
              differenceSeconds:
                recorded.durationSeconds != null && result.officialSeconds != null
                  ? recorded.durationSeconds - result.officialSeconds
                  : null,
            },
          }),
        },
      }),
      id,
      title,
      date,
      type: event.raceType ?? 'trail',
      status,
      reviewed: !!review,
      ...(access.feedback &&
        (!candidate || review) && {
          feedback: {
            source: 'raceReview' as const,
            id: review?.id ?? null,
            date,
            revision: review?.revision ?? null,
            perceivedEffort: review?.perceivedEffort ?? null,
            satisfaction: review?.satisfaction ?? null,
            limiters: review?.limiters ?? null,
            ...(feedbackAccess?.notes && { limiterNote: review?.limiterNote ?? null }),
            ...(feedbackAccess?.workout &&
              status !== 'dns' &&
              source && {
                linkedWorkout: linkedWorkoutReport(
                  facts.workouts,
                  date,
                  link,
                  review?.activity?.id,
                ),
              }),
          },
        }),
      ...(access.raceResults && candidate && !review && { dateConflict: true as const }),
      hasActivity: permitted ? !!source : null,
      hasRoute: permitted ? !!link?.route : null,
      ...(permitted && {
        track: link?.route
          ? link.route.source === 'course'
            ? 'courseCopy'
            : 'recorded'
          : 'missing',
      }),
      ...(measured && {
        recording: {
          source: manual ? 'manual' : 'watch',
          durationSeconds: measured.durationSeconds ?? null,
          distanceMeters: measured.distanceMeters ?? null,
          ascentMeters,
          paceSecondsPerKm: pace,
        },
      }),
      activityId: source ? activityId : null,
      provider: source ? (manual ? 'manual' : (watch?.provider ?? 'watch')) : null,
      distanceMeters,
      // Legacy history includes reported partials. New measurements use recording only.
      ...(measured && { recordedDistanceMeters: measured.distanceMeters ?? null }),
      ascentMeters,
      timeSeconds,
      timeSource,
      paceSecondsPerKm: timeSource === 'owner' ? null : pace,
      edition: access.raceResults ? (event.raceEdition ?? null) : null,
      best: false,
      comparable: false,
      comparison: '',
      editions: [],
      suggestions: [],
    };
  });
  return { rows, ownerSeconds };
}

function compareEditions(rows: RaceHistoryRow[], access: Access) {
  const series = new Map<string, RaceHistoryRow[]>(),
    names = new Map<string, RaceHistoryRow[]>();
  for (const row of rows) {
    const key = titleKey(row.title);
    if (key) {
      if (!names.has(key)) names.set(key, []);
      names.get(key)!.push(row);
    }
    if (row.edition) {
      const key = row.edition.series;
      if (!series.has(key)) series.set(key, []);
      series.get(key)!.push(row);
    }
  }
  const ref = ({ id, date, title }: RaceHistoryRow) => ({ id, date, title });
  for (const row of rows) {
    row.best = false;
    row.comparable = false;
    const e = row.edition;
    const group = e ? (series.get(e.series) ?? []) : [];
    row.editions = group
      .filter((r) => r !== row)
      .slice(0, 10)
      .map(ref);
    row.suggestions = (names.get(titleKey(row.title)) ?? [])
      .filter((r) => r !== row && (!e || !r.edition))
      .slice(0, 10)
      .map(ref);
    if (!access.raceResults) row.comparison = 'Result metrics not shared';
    else if (!e) row.comparison = 'Confirm the series, course and distance first';
    else if (row.status !== 'finished' || !row.timeSeconds)
      row.comparison = 'A confirmed finish and time are required';
    else {
      const comparable = group.filter(
        (r) =>
          r.type === row.type &&
          r.edition?.variant === e.variant &&
          r.edition.distanceMeters === e.distanceMeters &&
          r.status === 'finished' &&
          r.timeSource === row.timeSource &&
          r.timeSeconds,
      );
      row.comparable =
        new Set(
          comparable.map((r) =>
            r.timeSource === 'owner' || r.timeSource === 'official' ? r.id : r.activityId,
          ),
        ).size > 1;
      row.best = row.comparable && comparable.every((r) => r.timeSeconds! >= row.timeSeconds!);
      row.comparison = row.comparable
        ? 'Same series, course, distance and time source'
        : 'No other confirmed finish with the same type, course, distance and time source';
    }
  }
}

function matches(r: RaceHistoryRow, q: RaceHistoryQuery) {
  if (q.year && q.year !== 'all' && Number(r.date.slice(0, 4)) !== q.year) return false;
  if ((q.from && r.date < q.from) || (q.to && r.date > q.to)) return false;
  if (
    (q.type && r.type !== q.type) ||
    (q.status && r.status !== q.status) ||
    (q.bestOnly && !r.best)
  )
    return false;
  if (q.search && !normalize(r.title).includes(normalize(q.search))) return false;
  const meters = r.recording?.source === 'watch' ? r.recording.distanceMeters : null;
  if (q.minMeters !== undefined && (meters === null || meters < q.minMeters)) return false;
  if (q.maxMeters !== undefined && (meters === null || meters > q.maxMeters)) return false;
  return [...(q.alsoMissing ?? []), ...(q.missing ? [q.missing] : [])].every((field) =>
    field === 'any' ? !!r.missing?.length : r.missing?.includes(field),
  );
}

function missingFields(row: RaceHistoryRow): NonNullable<RaceHistoryRow['missing']> {
  const missing: NonNullable<RaceHistoryRow['missing']> = [];
  if (row.status === 'unknown') missing.push('result');
  if (!row.reviewed) missing.push('review');
  if (row.status !== 'dns') {
    // A surviving review snapshot supplies watch facts, but cannot open a live activity.
    if (row.hasActivity === false || row.provider === 'watch') missing.push('activity');
    if (row.track && row.track !== 'recorded') missing.push('route');
  }
  return missing;
}

function sum(values: (number | null)[]) {
  const measured = values.filter((v) => v !== null);
  return {
    count: measured.length,
    value: measured.length ? measured.reduce((a, b) => a + b, 0) : null,
  };
}
function sumRecordings(
  rows: RaceHistoryRow[],
  field: 'distanceMeters' | 'ascentMeters' | 'timeSeconds',
) {
  const values = new Map<string, number>();
  for (const row of rows) {
    const value = row[field];
    const key =
      row.activityId ??
      (field === 'distanceMeters' && row.result?.partialDistanceMeters != null ? row.id : null);
    if (key && row.status !== 'dns' && value !== null && !values.has(key)) values.set(key, value);
  }
  return sum([...values.values()]);
}
function measurements(rows: RaceHistoryRow[], source: 'watch' | 'manual') {
  const recordings = new Set<string>();
  const duration = new Map<string, number>(),
    distance = new Map<string, number>(),
    ascent = new Map<string, number>();
  // Different snapshots of the same recording can have different gaps. Take the
  // first known measurement in canonical order, never add two copies of a run.
  for (const { recording, activityId, status } of rows) {
    if (!activityId || status === 'dns' || recording?.source !== source) continue;
    recordings.add(activityId);
    if (recording.durationSeconds != null && !duration.has(activityId))
      duration.set(activityId, recording.durationSeconds);
    if (recording.distanceMeters != null && !distance.has(activityId))
      distance.set(activityId, recording.distanceMeters);
    if (recording.ascentMeters != null && !ascent.has(activityId))
      ascent.set(activityId, recording.ascentMeters);
  }
  return {
    recordings: recordings.size,
    durationSeconds: sum([...duration.values()]),
    distanceMeters: sum([...distance.values()]),
    ascentMeters: sum([...ascent.values()]),
  };
}
function totals(rows: RaceHistoryRow[], access: Access) {
  const count = (status: RaceHistoryRow['status']) =>
    rows.filter((r) => r.status === status).length;
  const finished = count('finished'),
    dnf = count('dnf');
  const times = (source: RaceHistoryRow['timeSource']) => {
    const timed = rows.filter((r) => r.timeSource === source);
    return source === 'watch' || source === 'manual'
      ? sumRecordings(timed, 'timeSeconds')
      : sum(timed.map((r) => r.timeSeconds));
  };
  // Outcomes are part of base race history. Official details require structured access.
  const eligible = rows.filter((r) => r.status !== 'dns' && r.hasActivity !== null);
  const partials = rows.flatMap((r) =>
    r.status === 'dnf' && r.result?.partialDistanceMeters != null
      ? [r.result.partialDistanceMeters]
      : [],
  );
  return {
    ...(access.feedback && {
      limitations: countLimitations(
        rows.flatMap((r) =>
          r.feedback && r.status !== 'dns'
            ? [r.feedback.limiters ?? r.feedback.linkedWorkout?.limiters]
            : [],
        ),
      ),
    }),
    coverage: {
      results: { count: rows.length - count('unknown'), eligible: rows.length },
      ...(access.activities && {
        activities: {
          count: eligible.filter((r) => r.hasActivity && r.provider !== 'watch').length,
          eligible: eligible.length,
        },
        tracks: {
          count: eligible.filter((r) => r.track === 'recorded').length,
          eligible: eligible.length,
        },
      }),
    },
    ...(access.activities && { recorded: measurements(rows, 'watch') }),
    ...(access.manual && { manual: measurements(rows, 'manual') }),
    ...(access.structured && partials.length > 0 && { reportedPartialMeters: sum(partials) }),
    events: rows.length,
    starts: finished + dnf,
    finished,
    dnf,
    dns: count('dns'),
    unknown: count('unknown'),
    distanceMeters: sumRecordings(rows, 'distanceMeters'),
    ascentMeters: sumRecordings(rows, 'ascentMeters'),
    times: {
      owner: times('owner'),
      watch: times('watch'),
      manual: times('manual'),
      official: times('official'),
    },
  };
}

export function raceHistoryPage(rows: RaceHistoryRow[], query: RaceHistoryQuery, access: Access) {
  const { sort = 'date', direction = 'desc', limit = 20 } = query;
  rows.sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id));
  compareEditions(rows, access);
  for (const row of rows) row.missing = missingFields(row);
  const season = rows.filter((r) =>
    matches(r, { year: query.year, from: query.from, to: query.to }),
  );
  const selected = season.filter((r) => matches(r, query));
  // Resolve duplicate legacy snapshots in stable date/ID order before display sorting.
  const filteredTotals = totals(selected, access);
  const value = (r: RaceHistoryRow) =>
    sort === 'date'
      ? r.date
      : sort === 'time'
        ? r.timeSeconds
        : r.recording?.source === 'watch'
          ? r.recording.distanceMeters
          : null;
  selected.sort((a, b) => {
    const x = value(a),
      y = value(b);
    if (x === null || y === null) return Number(x === null) - Number(y === null);
    return (x < y ? -1 : x > y ? 1 : 0) * (direction === 'asc' ? 1 : -1);
  });
  const incomplete = selected.filter((r) => r.missing?.some((field) => field !== 'review'));
  const pages = Math.ceil(selected.length / limit);
  const page = Math.min(query.page ?? 1, Math.max(1, pages));
  return raceHistoryResultSchema.parse({
    rows: selected.slice((page - 1) * limit, page * limit),
    totals: filteredTotals,
    seasonTotals: totals(season, access),
    page,
    pages,
    access,
    ownerPath: raceHistoryPath({ ...query, page }),
    incomplete: {
      count: incomplete.length,
      preview: incomplete.slice(0, 5).map(({ id, title, date, missing }) => ({
        id,
        title,
        date,
        missing: missing?.filter((f) => f !== 'review'),
      })),
    },
    missingPaths: Object.fromEntries(
      (['result', 'activity', 'route'] as const).flatMap((field) => {
        if (!selected.some((r) => r.missing?.includes(field))) return [];
        const alsoMissing = [
          ...new Set([...(query.alsoMissing ?? []), ...(query.missing ? [query.missing] : [])]),
        ].filter((m) => m !== field && m !== 'any');
        return [
          [
            field,
            raceHistoryPath({
              ...query,
              page: 1,
              missing: field,
              alsoMissing: alsoMissing.length ? alsoMissing : undefined,
            }),
          ],
        ];
      }),
    ),
  });
}

export async function readRaceHistory(
  tx: Transaction,
  body: unknown,
  history?: HistoryScope,
  grantId?: string,
) {
  const q = raceHistoryQuerySchema.parse(body);
  const {
    grant,
    today,
    from,
    to,
    ids,
    activities,
    access,
    facts,
    linked,
    recorded,
    workout,
    feedbackProposals,
  } = await historyProjection(tx, q, history, 'history');
  const year = q.year ?? (q.from || q.to || grant ? 'all' : Number(today.slice(0, 4)));
  const visible = new Set(facts.events.map((e) => e.id));
  const query = {
    ...q,
    year,
    raceIds: ids?.filter((id) => visible.has(id)),
    ...(grant && { scopeFrom: from ?? undefined, scopeTo: to }),
    hideStructured: !access.structured || undefined,
    hidePublished: !access.published || undefined,
    hideResults: !access.raceResults || undefined,
    hideActivities: !activities || undefined,
    hideManual: !access.manual || undefined,
  };
  const result = raceHistoryPage(
    projectRaces(facts, recorded, access, { notes: !!history?.includeNotes, workout }),
    query,
    access,
  );
  if (grant) {
    const matching = history?.raceMatching;
    result.proposals = {
      linkRaceIds:
        access.activities && matching?.propose
          ? result.rows
              .filter(
                (r) =>
                  r.hasActivity !== null &&
                  (matching.raceIds === 'all' || matching.raceIds.includes(r.id)),
              )
              .map((r) => r.id)
          : [],
      ...(feedbackProposals && { feedback: true as const }),
      results: !!(access.structured && grant.raceResults?.propose),
      ...(access.structured && grant.raceLessons?.propose && { lessons: true }),
    };
    if ((result.proposals.results || result.proposals.feedback) && grantId) {
      // Only a scoped race and its recording can supply the baseline for this proposal.
      const courseRevisions = new Map(
        (
          await tx<{ race_id: string; revision: number }[]>`
        select race_id,revision from race_analysis.courses where race_id=any(${result.rows.map((row) => row.id)}::uuid[])`
        ).map((course) => [course.race_id, course.revision]),
      );
      for (const row of result.rows) {
        const review = facts.reviews.find((r) => r.eventId === row.id);
        if (review && review.raceDate !== row.date) continue;
        if (result.proposals.feedback && row.feedback) {
          row.feedback.contextDigest = digest(
            canonical({
              grantId,
              history,
              race: row.id,
              event: facts.events.find((e) => e.id === row.id)?.revision,
              feedback: row.feedback,
              link: linked.get(row.id)?.revision,
              course: !review ? (courseRevisions.get(row.id) ?? 0) : undefined,
              plan: !review ? facts.planRevisions?.get(row.id) : undefined,
            }),
          );
        }
        if (!result.proposals.results || !row.result) continue;
        row.result.contextDigest = digest(
          canonical({
            grantId,
            race: row.id,
            date: row.date,
            event: facts.events.find((e) => e.id === row.id)?.revision,
            review: review && [review.id, review.revision],
            link: access.activities ? linked.get(row.id)?.revision : undefined,
            course: !review ? (courseRevisions.get(row.id) ?? 0) : undefined,
            plan: !review ? facts.planRevisions?.get(row.id) : undefined,
            // The projected row has no activity ID for excluded or unavailable recordings.
            recording:
              row.provider === 'manual'
                ? facts.workouts.find((w) => w.id === row.activityId)?.revision
                : recorded.find((a) => a.id === row.activityId)?.revision,
            facts: row.result,
          }),
        );
      }
    }
  }
  return result;
}

export async function historyProjection(
  tx: Transaction,
  q: RaceHistoryQuery,
  history?: HistoryScope,
  surface: 'history' | 'comparison' = 'comparison',
) {
  const grant = history?.raceHistory;
  assert(!history || grant?.read, 'forbidden', 'Approve Race history in Agent workspace.', 403);
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const today = todayInTimeZone(zone);
  const from =
    [history?.from, grant?.from, q.scopeFrom]
      .filter((v): v is string => !!v)
      .sort()
      .at(-1) ?? null;
  const to = [today, history?.to ?? today, grant?.to ?? today, q.scopeTo ?? today].sort()[0]!;
  const allowed = grant?.raceIds;
  const ids =
    allowed && allowed !== 'all'
      ? allowed.filter((id) => !q.raceIds || q.raceIds.includes(id))
      : q.raceIds;
  const activities = !q.hideActivities && (!history || history.categories.includes('activities'));
  const access: Access = {
    raceHistory: true,
    ...(surface === 'history' && grant?.raceFeedback?.read && { feedback: true as const }),
    ...(!q.hideResults &&
      !q.hideStructured &&
      (!history || grant?.raceResults?.structured) && { structured: true }),
    ...(!q.hideResults &&
      !q.hideStructured &&
      !q.hidePublished &&
      (!history || grant?.raceResults?.published) && { published: true }),
    raceResults: !q.hideResults && (!history || !!grant?.raceResults),
    activities,
    manual: activities && !q.hideManual && (!history || history.categories.includes('training')),
  };
  const linkedReportsGranted = !!(
    access.feedback &&
    history?.includeFollowUp &&
    history.categories.includes('training') &&
    history.categories.includes('activities')
  );
  const workout = linkedReportsGranted && access.manual;
  // Simulation reads the full grant. A reduced query must not issue a digest for
  // a different baseline, or reveal whether an omitted recording has a report.
  const feedbackProposals =
    access.feedback && grant?.raceFeedback?.propose && (!linkedReportsGranted || workout);
  const facts = await raceHistoryFacts(
    tx,
    from,
    to,
    ids,
    access.manual,
    !!(grant?.raceResults?.propose || feedbackProposals),
    workout,
  );
  const linked = new Map(facts.links.map((l) => [l.eventId, l]));
  const recorded = activities
    ? await visibleRaceActivities(tx, [
        ...facts.links.flatMap((l) =>
          l.activityId && l.provider !== 'manual' ? [l.activityId] : [],
        ),
        ...facts.reviews.flatMap((r) =>
          !linked.has(r.eventId) && r.activity ? [r.activity.id] : [],
        ),
      ])
    : [];
  return {
    grant,
    today,
    zone,
    from,
    to,
    ids,
    activities,
    access,
    facts,
    linked,
    recorded,
    workout,
    feedbackProposals,
  };
}
