import {
  historicalScope,
  raceRecordingSchema,
  raceSelectionSchema,
  type GrantScope,
  type RaceLink,
  type RaceRecording,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { loadProfile } from '../../instance/services';
import { projectTraces } from './trace-projection';
import {
  recordedMeasurements,
  recordingMetadata,
  visibleRaceActivities,
} from '../activity-records/public/server';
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

async function loadRecording(tx: Transaction, body: unknown, access: GrantScope | null) {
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
  if (access && metadata?.first != null && metadata.last != null) {
    // The race itself passed the date filter. Also check overnight recordings.
    requireInScope(formatDateInTimeZone(new Date(metadata.first), zone) === race.date);
    requireInScope(formatDateInTimeZone(new Date(metadata.last), zone) <= to);
  }
  const recording = raceRecordingSchema.parse({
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
