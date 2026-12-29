import {
  activityProviderLabel,
  hasRunningOrHikingGarminRoute,
  hasRunningOrHikingRoute,
  isRunningOrHiking,
  raceSelectionForMatches,
  type Activity,
  type GarminGps,
  type HistoryScope,
  type MatchCandidate,
  type MatchRow,
  type TrackAnalysis,
  type TrainingEvent,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import type { Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { findRaceEvent } from '../training/public/server';
import { raceDownloadAccess } from '../../instance/recorded-route';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { todayInTimeZone } from '../training/public/shared';
import {
  readActivityRoute,
  savedActivityRouteIds,
  uncachedGarminTrackDigests,
} from '../activity-records/public/server';
import { readAsset, readCourse } from './repository';
import { parseTrack } from './parse';
import { groundDistance } from './geometry';

export function clock(instant: string, zone: string) {
  return new Intl.DateTimeFormat('en-GB', {
    timeZone: zone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(new Date(instant));
}
const minutes = (value: string) => Number(value.slice(0, 2)) * 60 + Number(value.slice(3, 5));

type ManualRecording = Pick<
  MatchCandidate,
  'id' | 'revision' | 'distanceMeters' | 'durationSeconds' | 'sport' | 'elevationMeters'
> & { provider: 'manual'; startedAt: null };
export function rankCandidate(
  a: Activity | ManualRecording,
  zone: string,
  start: string | null,
  course: TrackAnalysis | null,
  conflict: boolean,
  nearStart?: boolean,
): MatchCandidate {
  const reasons = ['Same local day', a.sport];
  let score = 0;
  if (start && a.startedAt) {
    const diff = Math.abs(minutes(clock(a.startedAt, zone)) - minutes(start));
    score += Math.max(0, 40 - diff / 3);
    reasons.push(diff + ' min from planned start');
  }
  for (const [label, actual, target, weight] of [
    ['distance', a.distanceMeters, course?.distanceMeters, 40],
    ['climbing', a.elevationMeters, course?.ascentMeters, 15],
  ] as const) {
    if (actual == null || target == null || target <= 0) continue;
    const difference = Math.abs(actual - target) / target;
    score += weight * Math.max(0, 1 - difference * 2);
    reasons.push(Math.round(difference * 100) + '% ' + label + ' difference');
  }
  if (nearStart !== undefined) {
    score += nearStart ? 10 : -10;
    reasons.push(nearStart ? 'Near course start' : 'Start differs from course');
  }
  if (conflict) reasons.push('Already linked elsewhere');
  return {
    id: a.id,
    revision: a.revision,
    sport: a.sport,
    provider: a.provider,
    startedAt: a.startedAt,
    durationSeconds: a.durationSeconds,
    distanceMeters: a.distanceMeters,
    elevationMeters: a.elevationMeters,
    routeAvailable:
      a.provider !== 'manual' && (hasRunningOrHikingRoute(a) || hasRunningOrHikingGarminRoute(a)),
    score: Math.round(score),
    reasons,
    conflict,
  };
}

export const recordingLabel = (candidate: MatchCandidate, zone: string) =>
  [
    candidate.provider === 'manual' ? 'Manual' : activityProviderLabel(candidate.provider),
    candidate.startedAt ? clock(candidate.startedAt, zone) : null,
    candidate.sport,
    candidate.distanceMeters == null ? null : (candidate.distanceMeters / 1000).toFixed(2) + ' km',
  ]
    .filter(Boolean)
    .join(' · ');

function associations(state: WorkspaceState) {
  const linked = new Map(state.raceReviews.map((r) => [r.eventId, r.activity?.id ?? null]));
  for (const link of state.raceLinks) linked.set(link.eventId, link.activityId);
  return linked;
}

// Never contact a provider to score candidates. A broken cached track must not prevent a link.
async function nearby(tx: Transaction, activity: Activity, course: TrackAnalysis | null) {
  const start = course?.points[0];
  if (!start) return;
  const cached = await readActivityRoute(tx, activity.id);
  if (!cached?.gpx) return;
  try {
    const recorded = parseTrack({ name: 'route.gpx', bytes: Buffer.from(cached.gpx) }, 'course')
      .points[0];
    if (recorded) return groundDistance(start, recorded) <= 500;
  } catch {
    return;
  }
}

type DownloadAccess = Awaited<ReturnType<typeof raceDownloadAccess>>;

export function garminGpsEvidence(
  activity: Activity,
  saved: boolean,
  access: DownloadAccess,
  canImport: boolean,
  conflict: boolean,
): GarminGps {
  const indoor = [
    activity.garminActivityType?.typeKey,
    activity.sportSubgroup,
    activity.sport,
  ].some((key) => key === 'treadmill_running' || key === 'indoor_running' || key === 'virtual_run');
  const evidence = saved
    ? 'cached'
    : indoor
      ? 'indoor'
      : activity.garminRouteAvailable === true
        ? 'hint'
        : activity.garminRouteAvailable === false
          ? 'noPolyline'
          : 'unknown';
  if (!canImport)
    return {
      evidence,
      availability: 'withheld',
      action: null,
      reason: 'Route imports were not shared.',
    };
  if (conflict)
    return {
      evidence,
      availability: 'conflict',
      action: null,
      reason: 'Already linked elsewhere.',
    };
  if (saved)
    return {
      evidence,
      availability: 'local',
      action: 'provider',
      reason: 'GPS track saved locally. No Garmin download.',
    };
  if (evidence === 'indoor')
    return {
      evidence,
      availability: 'unsupported',
      action: null,
      reason: 'Indoor recording. Link without GPS or upload a file.',
    };
  if (evidence === 'noPolyline')
    return {
      evidence,
      availability: 'unsupported',
      action: null,
      reason: 'Garmin reports no route. Link without GPS or upload a file.',
    };
  const availability = access?.status(activity.externalId) ?? 'disabled';
  const summary = evidence === 'hint' ? 'Garmin reports a GPS track.' : 'GPS unknown.';
  if (availability === 'disabled')
    return {
      evidence,
      availability,
      action: null,
      reason: summary + ' Garmin is disabled. Enable it in Activity sources or upload a file.',
    };
  if (availability === 'paused')
    return {
      evidence,
      availability,
      action: null,
      reason: summary + ' Garmin sync is paused. Resume it and search again.',
    };
  if (availability === 'unavailable')
    return {
      evidence,
      availability,
      action: null,
      reason:
        summary + ' Garmin unavailable for this recording. Check the connection or upload a file.',
    };
  if (availability === 'rateLimited')
    return {
      evidence,
      availability,
      action: null,
      reason: summary + ' Garmin is limiting downloads. Search again after the wait.',
      retryAt: access?.retryAt,
    };
  return evidence === 'hint'
    ? {
        evidence,
        availability,
        action: 'provider',
        reason: summary,
      }
    : {
        evidence,
        availability,
        action: 'tryGarmin',
        reason: 'GPS unknown. The Garmin summary has no route information.',
      };
}

async function candidatesForRace(
  tx: Transaction,
  state: WorkspaceState,
  race: { id: string; date: string },
  linked: Map<string, string | null>,
  savedRoutes: ReadonlySet<string>,
  track: TrackAnalysis | null,
  start: string | null,
  shareTraining: boolean,
  downloads: DownloadAccess,
  canImport: boolean,
) {
  const zone = state.profile?.timezone ?? 'UTC';
  const candidates: MatchCandidate[] = [];
  const conflictFor = (id: string) =>
    [...linked].some(([raceId, activityId]) => raceId !== race.id && activityId === id);
  // Manual completions belong to Training. Never infer a start from a planned workout.
  if (shareTraining) {
    for (const workout of state.workouts) {
      const done = workout.completion;
      if (
        done?.source !== 'manual' ||
        done.status === 'skipped' ||
        done.performedDate !== race.date ||
        !workout.sport ||
        !isRunningOrHiking({ sport: workout.sport })
      )
        continue;
      candidates.push(
        rankCandidate(
          {
            id: workout.id,
            revision: workout.revision,
            provider: 'manual',
            startedAt: null,
            sport: workout.sport,
            durationSeconds: done.durationSeconds,
            distanceMeters: done.distanceMeters,
            elevationMeters: done.elevationGainMeters ?? null,
          },
          zone,
          start,
          track,
          conflictFor(workout.id),
        ),
      );
    }
  }
  for (const activity of state.activities) {
    if (activity.localDate !== race.date || !isRunningOrHiking(activity)) continue;
    const conflict = conflictFor(activity.id);
    const saved = savedRoutes.has(activity.id);
    const candidate = rankCandidate(
      activity,
      zone,
      start,
      track,
      conflict,
      saved ? await nearby(tx, activity, track) : undefined,
    );
    if (activity.provider === 'garmin') {
      candidate.garminGps = garminGpsEvidence(activity, saved, downloads, canImport, conflict);
      // The legacy flag advertises only usable tracks. Unknown GPS requires an explicit attempt.
      candidate.routeAvailable = saved || candidate.garminGps.action === 'provider';
    } else if (activity.provider === 'igpsport' && saved) candidate.routeAvailable = true;
    candidates.push(candidate);
  }
  candidates.sort(
    (a, b) =>
      Number(a.conflict) - Number(b.conflict) ||
      b.score - a.score ||
      (a.startedAt ?? '').localeCompare(b.startedAt ?? '') ||
      a.id.localeCompare(b.id),
  );
  return candidates;
}

function isAmbiguous([first, second]: MatchCandidate[]) {
  return (
    !first ||
    first.conflict ||
    first.score <= 0 ||
    (!!second && !second.conflict && first.score === second.score)
  );
}

async function enrichmentOptions(
  tx: Transaction,
  links: WorkspaceState['raceLinks'],
  raceIds: string[],
) {
  const eligible = new Set<string>();
  const linked = links.flatMap(({ eventId, activityId, route }) =>
    raceIds.includes(eventId) && activityId && route?.source === 'garmin'
      ? [{ eventId, activityId, assetId: route.assetId }]
      : [],
  );
  if (!linked.length) return eligible;
  const tracks = await uncachedGarminTrackDigests(
    tx,
    linked.map((link) => link.activityId),
  );
  if (!tracks.size) return eligible;
  const assets = await tx<{ id: string; sha256: string }[]>`
    select id, sha256 from race_analysis.assets where id=any(${linked.map((link) => link.assetId)})`;
  const fingerprints = new Map(assets.map((asset) => [asset.id, asset.sha256]));
  for (const { eventId, activityId, assetId } of linked) {
    const track = tracks.get(activityId);
    if (track && track === fingerprints.get(assetId)) eligible.add(eventId);
  }
  return eligible;
}

export async function matchCandidates(
  tx: Transaction,
  body: unknown,
  history?: HistoryScope,
  prospective?: TrainingEvent[],
) {
  const { raceIds } = raceSelectionForMatches.parse(body);
  const permitted = history?.raceMatching;
  if (history)
    assert(
      history.categories.includes('activities') &&
        (permitted?.raceIds === 'all' || raceIds.every((id) => permitted?.raceIds.includes(id))),
      'forbidden',
      'Race or activity access is missing.',
      403,
    );
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC',
    today = todayInTimeZone(zone);
  const races = await Promise.all(
    raceIds.map(async (id) => {
      const race = prospective?.find((event) => event.id === id) ?? (await findRaceEvent(id, tx));
      assert(
        race &&
          race.date <= today &&
          (!history ||
            (history.raceHistory &&
              race.date >= history.raceHistory.from &&
              race.date <= history.raceHistory.to)),
        'race_unavailable',
        'Choose an available race within the approved history period.',
        409,
      );
      return race;
    }),
  );
  const dates = new Set(races.map((r) => r.date));
  const state = await loadWorkspace(tx, undefined, {
    records: 'linked',
    activityDates: [...dates],
  });
  const linked = associations(state);
  const savedRoutes = await savedActivityRouteIds(
    tx,
    state.activities
      .filter((activity) => dates.has(activity.localDate) && isRunningOrHiking(activity))
      .map((activity) => activity.id),
  );
  const canImport = !history || !!permitted?.importRoutes;
  const downloads =
    canImport &&
    state.activities.some(
      (a) => a.provider === 'garmin' && dates.has(a.localDate) && isRunningOrHiking(a),
    )
      ? await raceDownloadAccess(tx)
      : null;
  const enrichable =
    !history && downloads ? await enrichmentOptions(tx, state.raceLinks, raceIds) : null;
  const rows: MatchRow[] = [];
  for (const race of races) {
    const link = state.raceLinks.find((l) => l.eventId === race.id);
    const review = state.raceReviews.find((r) => r.eventId === race.id);
    const plan = state.racePlans.find((p) => p.eventId === race.id);
    const course = await readCourse(race.id, tx, race.raceType ?? null);
    const track = course.assetId ? ((await readAsset(course.assetId, tx))?.analysis ?? null) : null;
    const current = linked.get(race.id) ?? null;
    const candidates = await candidatesForRace(
      tx,
      state,
      race,
      linked,
      savedRoutes,
      track,
      plan?.startTime ?? null,
      !history || history.categories.includes('training'),
      downloads,
      canImport,
    );
    const active = candidates.find((c) => c.id === current);
    // Never share an out-of-window or removed recording's stored ID or facts.
    const recording = active
      ? recordingLabel(active, zone)
      : current
        ? 'Recording unavailable'
        : link?.sampleId
          ? 'Uploaded FIT'
          : null;
    const row = {
      raceId: race.id,
      title: race.title,
      date: race.date,
      expectedRaceRevision: race.revision,
      expectedLinkRevision: link?.revision ?? 0,
      activityId: active?.id ?? null,
      recording,
      route: link?.route?.source ?? null,
      ...(!history && link?.sampleId && { hasFitWithoutRoute: true as const }),
      ...(active?.provider === 'garmin' &&
        active.id === link?.activityId &&
        enrichable?.has(race.id) &&
        state.activities.some(
          (a) => a.id === active.id && downloads?.status(a.externalId) === 'ready',
        ) && { canEnrich: true as const }),
      hasCourse: !!course.assetId,
      hasReview: !!review,
      ambiguous: isAmbiguous(candidates),
      candidates,
    };
    rows.push({
      ...row,
      matchDigest: digest(
        canonical({
          // A prospective event has no saved ID. Its draft reference is
          // stable from read-only preflight through the owner's decision.
          row:
            prospective && 'pastRace' in race && race.pastRace
              ? { ...row, raceId: race.pastRace.draftRef }
              : row,
          // Bind a remote action to the verified connection without exporting its identity.
          garminRevision:
            candidates.some((c) => c.garminGps?.availability === 'ready') || row.canEnrich
              ? downloads?.revision
              : undefined,
          courseRevision: course.revision,
          planRevision: plan?.revision,
          reviewRevision: review?.revision,
          link: link?.id,
          zone,
        }),
      ),
    });
  }
  return { rows, state };
}
