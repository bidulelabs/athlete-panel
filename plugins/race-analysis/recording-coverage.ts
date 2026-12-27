import {
  historicalScope,
  analysisVersion,
  intervalPath,
  raceSplitsQuerySchema,
  raceSplitsResultSchema,
  splitPageSize,
  type PacingEvidence,
  raceIntervalsQuerySchema,
  raceIntervalsResultSchema,
  sameRecording,
  raceRecordingSchema,
  raceSelectionSchema,
  type GrantScope,
  type RaceLink,
  type RaceRecording,
  type RaceHistoryRow,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { loadProfile } from '../../instance/services';
import { digest } from '../../packages/host/src/crypto';
import { calculateSplits } from './recorded-splits';
import { intervalStats } from './interval-stats';
import { projectTraces } from './trace-projection';
import {
  recordedMeasurements,
  recordingMetadata,
  recordingMetadataById,
  visibleRaceActivities,
} from '../activity-records/public/server';
import type { historyProjection } from './race-history';
import { raceHistoryFacts } from '../training/public/server';
import { formatDateInTimeZone, todayInTimeZone } from '../training/public/shared';

type Metadata = Awaited<ReturnType<typeof recordingMetadata>>;
type Facts = Awaited<ReturnType<typeof raceHistoryFacts>>;

function requireInScope(value: unknown): asserts value {
  assert(
    value,
    'forbidden',
    'Choose a race and recording within approved activity and race analysis history.',
    403,
  );
}

function recordingWindow(access: GrantScope | null, raceId: string, today: string) {
  // Only the session-gated owner operation passes null. Missing agent history fails closed.
  if (access === null) return { from: null, to: today, manual: true, sensorsShared: true };
  const history = historicalScope(access);
  requireInScope(history && history.categories.includes('activities'));
  const grant = history.raceHistory;
  requireInScope(!isPublicDemo() && grant?.read && grant.raceAnalysis?.read);
  requireInScope(grant.raceIds === 'all' || grant.raceIds.includes(raceId));
  return {
    from: history.from && history.from > grant.from ? history.from : grant.from,
    to: [today, history.to, grant.to].sort()[0]!,
    manual: history.categories.includes('training'),
    sensorsShared: !!grant.raceSensors?.read,
  };
}

async function checkActivity(tx: Transaction, facts: Facts, activityId: string, date: string) {
  const provider = facts.links[0]?.provider;
  if (provider === 'manual') {
    // Training loads workouts only under an explicit training history grant.
    const done = facts.workouts.find((w) => w.id === activityId)?.completion;
    requireInScope(
      done?.source === 'manual' && done.performedDate === date && done.status !== 'skipped',
    );
    return;
  }
  const [activity] = await visibleRaceActivities(tx, [activityId]);
  requireInScope(activity?.localDate === date && (!provider || activity.provider === provider));
}

function recordingSource(link: RaceLink | undefined) {
  if (link?.sampleId) return { id: link.sampleId, source: 'manual' } as const;
  const route = link?.route;
  if (!route || route.source === 'course') return { id: null, source: null };
  return { id: route.assetId, source: route.source };
}

function recordingInWindow(metadata: Metadata, zone: string, date: string, to: string) {
  return (
    metadata?.first == null ||
    metadata.last == null ||
    (formatDateInTimeZone(new Date(metadata.first), zone) === date &&
      formatDateInTimeZone(new Date(metadata.last), zone) <= to)
  );
}

// The history page has already checked each activity's date and projected
// only visible links. Reuse those rows and fetch just this page's metadata.
export async function suggestionCoverage(
  tx: Transaction,
  rows: RaceHistoryRow[],
  p: Awaited<ReturnType<typeof historyProjection>>,
  access: GrantScope | null,
) {
  const entries = rows.flatMap((row) => {
    if (row.status === 'dns') return [];
    const { to } = recordingWindow(access, row.id, p.today);
    const link = p.linked.get(row.id);
    const { id } = recordingSource(link);
    if (!link || !id) return [];
    if (
      access &&
      (link.date !== row.date ||
        (link.activityId &&
          (link.activityId !== row.activityId ||
            (link.provider && link.provider !== row.provider))))
    )
      return [];
    return [{ row, id, to }];
  });
  const metadata = await recordingMetadataById(
    tx,
    entries.map((e) => e.id),
  );
  const result = new Map<string, { label: string; terrain: boolean }>();
  for (const { row, id, to } of entries) {
    const m = metadata.get(id);
    const c = m?.coverage;
    if (!c?.timestampedSamples || (access && !recordingInWindow(m, p.zone, row.date, to))) continue;
    const n = c.series.elevation?.samples ?? 0;
    result.set(row.id, {
      label: c.format.toUpperCase() + ' · ' + n + '/' + c.timestampedSamples + ' elevation samples',
      terrain: n > 1 && n >= c.timestampedSamples * 0.9 && !c.gaps && !c.missingTimestamps,
    });
  }
  return result;
}

function projectRecording(
  source: RaceRecording['source'],
  metadata: Metadata,
  hasActivity: boolean,
  sensorsShared: boolean,
) {
  const coverage = metadata?.coverage ?? null;
  if (coverage && !sensorsShared) {
    delete coverage.series.heartRate;
    delete coverage.series.cadence;
  }
  const provenance = !source
    ? null
    : source === 'manual'
      ? 'owner-upload'
      : metadata?.original
        ? 'provider-original'
        : 'stored-track';
  const status = coverage?.timestampedSamples
    ? 'recorded'
    : source
      ? 'route-only'
      : hasActivity
        ? 'summary-only'
        : 'unlinked';
  return { source, provenance, status, sensorsShared, coverage };
}

export async function loadRecording(tx: Transaction, body: unknown, access: GrantScope | null) {
  const { raceId } = raceSelectionSchema.parse(body);
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const { from, to, manual, sensorsShared } = recordingWindow(
    access,
    raceId,
    todayInTimeZone(zone),
  );
  const facts = await raceHistoryFacts(tx, from, to, [raceId], manual);
  const race = facts.events[0];
  requireInScope(race);
  const link = facts.links[0];
  const activityId = link ? link.activityId : facts.reviews[0]?.activity?.id;
  if (access && activityId) await checkActivity(tx, facts, activityId, race.date);
  const { id, source } = recordingSource(link);
  if (access && id) requireInScope(link?.date === race.date);
  const metadata = id ? await recordingMetadata(tx, id) : undefined;
  if (access) requireInScope(recordingInWindow(metadata, zone, race.date, to));
  const grant = access === null ? null : historicalScope(access)?.raceHistory;
  const intervalAccess =
    link &&
    id &&
    metadata?.coverage.timestampedSamples &&
    (access === null || grant?.raceAnalysis?.intervals || grant?.raceAnalysis?.splits)
      ? {
          stamp: {
            version: analysisVersion,
            recordingRevision: link.revision,
            key: digest(
              JSON.stringify([
                raceId,
                link.id,
                link.revision,
                id,
                metadata.coverage.processingVersion,
              ]),
            ),
          },
          sensors: access === null || !!grant?.raceSensors?.intervals,
        }
      : undefined;
  const recording = raceRecordingSchema.parse({
    ...(intervalAccess &&
      (access === null || grant?.raceAnalysis?.intervals) && { intervalAccess }),
    ...(intervalAccess &&
      (access === null || grant?.raceAnalysis?.splits) && {
        splitAccess: {
          stamp: intervalAccess.stamp,
          sensors: access === null || !!grant?.raceSensors?.splits,
        },
      }),
    raceId,
    recordingRevision: link?.revision ?? null,
    ...projectRecording(source, metadata, !!activityId, sensorsShared),
  });
  return { recording, id };
}

export async function readRecordingCoverage(
  tx: Transaction,
  body: unknown,
  access: GrantScope | null,
) {
  return (await loadRecording(tx, body, access)).recording;
}

export async function readOwnerTraces(tx: Transaction, body: unknown) {
  const { recording, id } = await loadRecording(tx, body, null);
  const data = id && recording.status === 'recorded' ? await recordedMeasurements(tx, id) : null;
  return { recording, ...projectTraces(data) };
}

export async function readRaceIntervals(tx: Transaction, body: unknown, access: GrantScope) {
  const { raceId, stamp, intervals, includeSensors = false } = raceIntervalsQuerySchema.parse(body);
  const grant = historicalScope(access)?.raceHistory;
  requireInScope(
    grant?.raceAnalysis?.intervals && (!includeSensors || grant.raceSensors?.intervals),
  );
  const { recording, id } = await loadRecording(tx, { raceId }, access);
  assert(
    id && sameRecording(recording.intervalAccess?.stamp, stamp),
    'stale_context',
    'Refresh race-recording and select the section on the current recording.',
    409,
  );
  const trace = projectTraces(await recordedMeasurements(tx, id));
  const sections = intervals.map((interval) => {
    const stats = intervalStats(
      trace,
      interval,
      !!recording.coverage?.recordedPauses,
      includeSensors,
    );
    assert(
      stats &&
        stats.elapsedSeconds >= 30 &&
        (interval.axis === 'seconds' || interval.to - interval.from >= 100),
      'invalid_interval',
      'Choose a recorded section of at least 30 seconds, and at least 100 m for distance selections. Keep distance endpoints outside gaps and pauses.',
      400,
    );
    return { interval, stats, ownerPath: intervalPath(raceId, { stamp, interval }) };
  });
  return raceIntervalsResultSchema.parse({
    raceId,
    stamp,
    partialDistance: trace.partialDistance,
    sections,
  });
}

export async function readRaceSplits(tx: Transaction, body: unknown, access: GrantScope) {
  const {
    raceId,
    stamp,
    preset,
    includeSensors = false,
    page = 1,
  } = raceSplitsQuerySchema.parse(body);
  const trace = await loadSplitTrace(tx, access, raceId, stamp, includeSensors);
  const result = calculateSplits(trace, preset, includeSensors, page);
  assert(
    page === 1 || result.rows.length,
    'invalid_page',
    'Choose a page of recorded splits.',
    400,
  );
  return raceSplitsResultSchema.parse(result);
}

async function loadSplitTrace(
  tx: Transaction,
  access: GrantScope,
  raceId: string,
  stamp: PacingEvidence['stamp'],
  includeSensors: boolean,
) {
  const grant = historicalScope(access)?.raceHistory;
  requireInScope(grant?.raceAnalysis?.splits && (!includeSensors || grant.raceSensors?.splits));
  const { recording, id } = await loadRecording(tx, { raceId }, access);
  assert(
    id && sameRecording(recording.splitAccess?.stamp, stamp),
    'stale_context',
    'Refresh race-recording and fetch the splits again.',
    409,
  );
  const trace = projectTraces(await recordedMeasurements(tx, id));
  return { recording, ...trace };
}

export async function verifySplitEvidence(
  tx: Transaction,
  access: GrantScope,
  { sourceRaceId: raceId, stamp, sections }: Omit<PacingEvidence, 'targetRaceId'>,
) {
  // A citation outside the current recording is stale, even when the ordinal
  // would exceed the public paging limit. Load one authorized trace for all rows.
  const trace = await loadSplitTrace(tx, access, raceId, stamp, false);
  for (const { split, interval } of sections) {
    const page = Math.ceil(Number(split.id.split('-')[1]) / splitPageSize);
    const result = calculateSplits(trace, split.preset, false, page);
    const row = result.rows.find((r) => r.id === split.id);
    assert(
      row &&
        row.complete &&
        result.version === split.version &&
        interval.axis === 'meters' &&
        interval.from === row.interval.from &&
        interval.to === row.interval.to,
      'stale_context',
      'Fetch the splits again and cite an exact, complete recorded section.',
      409,
    );
  }
}
