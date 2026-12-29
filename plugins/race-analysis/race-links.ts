import { randomUUID, createHash } from 'node:crypto';
import {
  isRouteImport,
  retainsAttachedFit,
  RACE_MATCH_BATCH_SIZE,
  type HistoryScope,
  saveMatchesSchema,
  type EntityChange,
  type GrantScope,
  type MatchRow,
  type MatchCandidate,
  type OwnerMatchCommand,
  type RaceLink,
} from '@athlete-panel/contracts';
import type { UploadedFile } from '../../packages/plugin-sdk/src';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { idempotent } from '../../packages/host/src/idempotency';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { persistAndAudit } from '../../instance/commit';
import {
  recordedRoutes,
  withRecordedRoutes,
  type DownloadedRoutes,
} from '../../instance/recorded-route';
import {
  finalizeRaceLinks,
  checkRetainedDemoWorkspace,
  raceIdsInPeriod,
} from '../training/public/server';
import { todayInTimeZone, formatDateInTimeZone } from '../training/public/shared';
import { matchCandidates, recordingLabel } from './match-candidates';
import { bindRecording } from '../activity-records/public/server';
import { parseTrack, decodeRecording } from './parse';
import { analyzeTrack } from './geometry';
import { readCourse, readAsset } from './repository';
import { storeAsset } from './service';

export const ownerMatches = (body: unknown) =>
  readSnapshot(async (tx) => (await matchCandidates(tx, body)).rows);

function requireMatching(access: GrantScope) {
  const history = access.history;
  assert(
    history?.raceHistory && history.raceMatching && history.categories.includes('activities'),
    'forbidden',
    'Approve past races and activity history in Agent workspace.',
    403,
  );
  return history;
}

export async function permittedRaceIds(tx: Transaction, history: HistoryScope) {
  const range = history.raceHistory;
  if (!range || !history.raceMatching) return [];
  const ids = history.raceMatching.raceIds;
  if (ids !== 'all') return ids;
  const today = todayInTimeZone((await loadProfile(tx))?.timezone);
  return raceIdsInPeriod(tx, range.from, range.to < today ? range.to : today);
}

export async function agentMatches(tx: Transaction, access: GrantScope, batch = 1) {
  const history = requireMatching(access);
  assert(
    Number.isSafeInteger(batch) && batch >= 1,
    'invalid_batch',
    'Choose a positive race batch number.',
    400,
  );
  const ids = await permittedRaceIds(tx, history);
  const end = batch * RACE_MATCH_BATCH_SIZE;
  const raceIds = ids.slice(end - RACE_MATCH_BATCH_SIZE, end);
  const races = raceIds.length ? (await matchCandidates(tx, { raceIds }, history)).rows : [];
  return { races, nextBatch: end < ids.length ? batch + 1 : null };
}

function checkedCandidate(c: OwnerMatchCommand, row: MatchRow) {
  const previous = !!(row.recording || row.route);
  const candidate = row.candidates.find((a) => a.id === c.activityId);
  assert(
    c.activityId === null
      ? c.expectedActivityRevision === null
      : candidate && !candidate.conflict && candidate.revision === c.expectedActivityRevision,
    'recording_conflict',
    'Choose an available recording and check its version.',
    409,
  );
  const remove = c.operation === 'unlink';
  assert(
    remove
      ? previous && c.activityId === null && c.route === 'none'
      : c.operation === (previous ? 'relink' : 'link') &&
          (candidate || c.route === 'manual' || c.route === 'course'),
    'invalid_link',
    'Check the requested link action and recording.',
    400,
  );
  return candidate;
}

function checkAgentSelection(c: OwnerMatchCommand, row: MatchRow) {
  assert(!row.recording || row.activityId, 'forbidden', 'This link requires owner review.', 403);
  if (c.operation !== 'unlink' && c.activityId !== row.activityId)
    assert(
      !row.ambiguous && row.candidates[0]?.id === c.activityId,
      'ambiguous_match',
      'Ask the owner to choose this recording in Races. Omit unresolved races from the proposal.',
      409,
    );
}

async function resolveRoute(
  tx: Transaction,
  c: OwnerMatchCommand,
  candidate: MatchCandidate | undefined,
  existing: RaceLink | undefined,
  proposed: RaceLink | undefined,
): Promise<RaceLink['route']> {
  switch (c.route) {
    case 'none':
      return null;
    case 'keep':
      assert(
        existing?.route && existing.activityId === c.activityId,
        'invalid_link',
        'A recorded route belongs to its original activity.',
        409,
      );
      return existing.route;
    case 'course': {
      const { assetId } = await readCourse(c.raceId, tx, null);
      assert(assetId, 'no_route', 'No saved course to copy.', 409);
      return { assetId, source: 'course' };
    }
    case 'manual':
      return { assetId: randomUUID(), source: 'manual' };
    case 'enrich':
      return { assetId: randomUUID(), source: 'garmin' };
    case 'tryGarmin':
      assert(
        candidate?.provider === 'garmin' && candidate.garminGps?.action === 'tryGarmin',
        'no_route',
        'Check the GPS evidence and review a new route choice.',
        409,
      );
      return { assetId: proposed?.route?.assetId ?? randomUUID(), source: 'garmin' };
    case 'provider':
      assert(
        candidate?.routeAvailable &&
          (candidate.provider !== 'garmin' || candidate.garminGps?.action === 'provider') &&
          (candidate.provider === 'garmin' ||
            candidate.provider === 'apple-health' ||
            candidate.provider === 'igpsport'),
        'no_route',
        'No provider track. Choose link only.',
        409,
      );
      return { assetId: proposed?.route?.assetId ?? randomUUID(), source: candidate.provider };
  }
}

export async function simulateRaceLinks(
  tx: Transaction,
  commands: readonly OwnerMatchCommand[],
  access: GrantScope | null,
  prior: EntityChange[] = [],
  samplesOnly = false,
) {
  const history = access ? requireMatching(access) : undefined;
  if (history)
    assert(
      history.raceMatching?.propose &&
        commands.every(
          (c) =>
            (history.raceMatching?.raceIds === 'all' ||
              history.raceMatching?.raceIds.includes(c.raceId)) &&
            c.route !== 'enrich' &&
            c.route !== 'manual' &&
            c.route !== 'course' &&
            (!isRouteImport(c.route) || history.raceMatching?.importRoutes),
        ),
      'forbidden',
      'This connection does not allow these race links or track imports.',
      403,
    );
  assert(
    commands.length > 0 &&
      new Set(commands.map((c) => c.raceId)).size === commands.length &&
      commands.length <= RACE_MATCH_BATCH_SIZE,
    'invalid_link',
    'Choose each race once, up to 20 races.',
    400,
  );
  let raceIds = commands.map((c) => c.raceId);
  if (history) {
    // Reconstruct the complete read batch, including skipped races, for owner review.
    const permitted = await permittedRaceIds(tx, history);
    assert(
      raceIds.every((id) => permitted.includes(id)),
      'forbidden',
      'A race is outside shared history.',
      403,
    );
    const index = permitted.indexOf(raceIds[0]!);
    const start = index - (index % RACE_MATCH_BATCH_SIZE);
    const batch = permitted.slice(start, start + RACE_MATCH_BATCH_SIZE);
    assert(
      raceIds.every((id) => batch.includes(id)),
      'stale_context',
      'Refresh race-matches and submit one batch at a time.',
      409,
    );
    raceIds = batch;
  }
  const { rows, state } = await matchCandidates(tx, { raceIds }, history);
  return simulateSelectedLinks(tx, commands, { rows, state }, prior, samplesOnly, !!access);
}

// Only the coordinated owner review may resolve an ambiguous candidate. All
// paths still recheck revisions, attachment compatibility and exclusive use.
export async function simulateSelectedLinks(
  tx: Transaction,
  commands: readonly OwnerMatchCommand[],
  { rows, state }: Awaited<ReturnType<typeof matchCandidates>>,
  prior: EntityChange[],
  samplesOnly: boolean,
  agent: boolean,
  ids?: { link: string; asset: string },
) {
  const next = structuredClone(state);
  for (const c of commands) {
    const row = rows.find((row) => row.raceId === c.raceId)!;
    assert(
      c.matchDigest === row.matchDigest &&
        c.expectedRaceRevision === row.expectedRaceRevision &&
        c.expectedLinkRevision === row.expectedLinkRevision,
      'stale_context',
      'Race or recording changed. Find matches again and review the selection.',
      409,
    );
    const existing = state.raceLinks.find((l) => l.eventId === c.raceId);
    const candidate = checkedCandidate(c, row);
    if (c.route === 'enrich')
      assert(
        !agent &&
          row.canEnrich &&
          existing?.activityId === candidate?.id &&
          candidate?.provider === 'garmin',
        'invalid_enrichment',
        'Choose the current Garmin recording that needs measurements.',
        409,
      );
    if (agent) checkAgentSelection(c, row);
    const proposed = prior.find(
      (v) => v.entity === 'raceLink' && (v.after as RaceLink)?.eventId === c.raceId,
    )?.after as RaceLink | undefined;
    const timeOnly = samplesOnly && c.route === 'manual';
    const route = timeOnly ? null : await resolveRoute(tx, c, candidate, existing, proposed);
    if (route && ids && isRouteImport(c.route)) route.assetId = ids.asset;
    const sampleId = timeOnly
      ? randomUUID()
      : retainsAttachedFit(existing?.activityId, c.activityId, c.route)
        ? existing?.sampleId
        : undefined;
    const value: RaceLink = {
      id: existing?.id ?? proposed?.id ?? ids?.link ?? randomUUID(),
      revision: existing?.revision ?? 1,
      eventId: c.raceId,
      title: row.title,
      date: row.date,
      activityId: c.activityId,
      activityRevision: c.expectedActivityRevision,
      provider: candidate?.provider ?? null,
      recording: candidate
        ? recordingLabel(candidate, state.profile?.timezone ?? 'UTC')
        : timeOnly
          ? 'Uploaded FIT'
          : null,
      ...(sampleId ? { sampleId } : {}),
      route,
    };
    if (candidate)
      assert(
        !next.raceLinks.some((l) => l.eventId !== c.raceId && l.activityId === candidate.id),
        'recording_conflict',
        'Choose each activity only once.',
        409,
      );
    next.raceLinks = next.raceLinks.filter((l) => l.eventId !== c.raceId);
    next.raceLinks.push(value);
  }
  const result = finalizeRaceLinks(state, next, new Set());
  assert(
    result.changes.length === commands.length &&
      result.changes.every((c) => c.entity === 'raceLink'),
    'unchanged_match',
    'Skip unchanged rows and review the batch again.',
    409,
  );
  return { ...result, rows };
}

const sha = (file: UploadedFile) => createHash('sha256').update(file.bytes).digest('hex');

export async function storeRecordedRoutes(
  tx: Transaction,
  commands: readonly OwnerMatchCommand[],
  changes: EntityChange[],
  downloaded: DownloadedRoutes,
  manual?: ReturnType<typeof decodeRecording>,
) {
  const tracks = await recordedRoutes(tx, commands, downloaded);
  for (const command of commands) {
    if (!isRouteImport(command.route) && command.route !== 'manual' && command.route !== 'enrich')
      continue;
    const link = changes.find(
      (c) => c.entity === 'raceLink' && (c.after as RaceLink)?.eventId === command.raceId,
    )?.after as RaceLink;
    const source = manual
      ? { gpx: manual.gpx, measurements: manual.normalized, garminKey: null }
      : tracks.get(command.activityId!)!;
    const { gpx, measurements, garminKey } = source;
    if (manual?.normalized.first != null) {
      const zone = (await loadProfile(tx))?.timezone ?? 'UTC';
      assert(
        formatDateInTimeZone(new Date(manual.normalized.first), zone) === link.date,
        'recording_date',
        'Choose a recording starting on this race date in your profile time zone.',
      );
    }
    if (measurements !== null)
      await bindRecording(tx, link.sampleId ?? link.route!.assetId, measurements, garminKey);
    if (!gpx) continue;
    const file = { name: 'recorded.gpx', bytes: Buffer.from(gpx) };
    const parsed = parseTrack(file, 'course');
    const track = analyzeTrack(parsed);
    await storeAsset(
      { raceId: command.raceId, file, format: parsed.format, fingerprint: sha(file), track },
      tx,
      link.route!.assetId,
    );
  }
}

export function saveMatches(body: unknown, manual?: UploadedFile) {
  const input = saveMatchesSchema.parse(body);
  assert(
    manual
      ? input.commands.length === 1 && input.commands[0]?.route === 'manual'
      : input.commands.every((c) => c.route !== 'manual'),
    'invalid_file',
    'Submit a GPX or FIT with exactly one race.',
    400,
  );
  return withRecordedRoutes((tx, downloaded) =>
    idempotent(
      tx,
      input.idempotencyKey,
      { operation: 'save-race-links', input, hash: manual ? sha(manual) : null },
      async () => {
        const recording = manual ? decodeRecording(manual) : undefined;
        const result = await simulateRaceLinks(
          tx,
          input.commands,
          null,
          [],
          recording?.gpx === null,
        );
        await storeRecordedRoutes(tx, input.commands, result.changes, downloaded, recording);
        const id = await persistAndAudit(tx, result.changes, 'Update race recordings');
        await checkRetainedDemoWorkspace(tx);
        return { id };
      },
    ),
  );
}

export async function readRecordedAsset(raceId: string, tx: Transaction) {
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  const route = state.raceLinks.find((l) => l.eventId === raceId)?.route;
  return route ? readAsset(route.assetId, tx) : null;
}
