import {
  createPastRaceSchema,
  historicalScope,
  isRunningOrHiking,
  pastRaceQuerySchema,
  pastRaceResponseSchema,
  type Activity,
  type GrantScope,
  type PastRaceDraft,
  type PastRacePreview,
  type PastRaceResponse,
  type EntityChange,
  type SourceActivity,
} from '@athlete-panel/contracts';
import { canonical, digest } from '../../packages/host/src/crypto';
import { transaction, type Transaction } from '../../packages/host/src/db';
import { assert } from '../../packages/host/src/errors';
import { loadProfile, loadWorkspace } from '../../instance/services';
import { persistAndAudit } from '../../instance/commit';
import { activitiesOnRaceDates, visibleRaceActivities } from '../activity-records/public/server';
import {
  raceImportIdentities,
  createPastRace,
  idempotent,
  checkRetainedDemoWorkspace,
} from '../training/public/server';
import { formatDateInTimeZone, todayInTimeZone, addDays } from '../training/public/shared';
import { clock } from './match-candidates';
import { blocked, compareRace, matchingIdentity, recordingWarnings } from './past-race-matches';

type Agent = { access: GrantScope; grantId: string };
type Bounds = { from: string | null; to: string };
type Window = PastRaceResponse['windows'];
const inside = (d: string, w: Bounds | null) => !!w && (!w.from || d >= w.from) && d <= w.to;
function windows(today: string, agent?: Agent): Window {
  const yesterday = addDays(today, -1);
  if (!agent) {
    const past = { from: null, to: yesterday };
    return { activities: past, races: past, results: past, create: past, selection: 'all' };
  }
  const h = historicalScope(agent.access),
    race = h?.raceHistory;
  assert(h && race?.read, 'forbidden', 'Share Race history before checking past races.', 403);
  const from = h.from && h.from > race.from ? h.from : race.from;
  const to = [yesterday, h.to, race.to].sort()[0]!;
  const selection = race.raceIds === 'all' ? 'all' : 'selected';
  const manage = race.managePastRaces;
  const create =
    manage && selection === 'all' && manage.from >= from && manage.to <= to ? manage : null;
  const races = from <= to ? { from, to } : null;
  const activityTo = h.to < yesterday ? h.to : yesterday;
  return {
    selection,
    races,
    create,
    activities:
      h.categories.includes('activities') && (!h.from || h.from <= activityTo)
        ? { from: h.from, to: activityTo }
        : null,
    results: race.raceResults?.structured ? races : null,
  };
}
function source(a: Activity, zone: string): SourceActivity {
  return {
    id: a.id,
    title: a.title,
    sport: a.sport,
    localDate: formatDateInTimeZone(new Date(a.startedAt), zone),
    start: clock(a.startedAt, zone),
    durationSeconds: a.durationSeconds,
    distanceMeters: a.distanceMeters,
    ascentMeters: a.elevationMeters,
  };
}
export async function sourceActivity(tx: Transaction, id: string) {
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const [a] = await visibleRaceActivities(tx, [id]);
  assert(
    a && isRunningOrHiking(a) && a.localDate < todayInTimeZone(zone),
    'activity_unavailable',
    'Choose a past run or hike from Activities.',
    404,
  );
  const result = source(a, zone);
  assert(
    result.localDate < todayInTimeZone(zone),
    'activity_unavailable',
    'Use the race-day workflow for today.',
    409,
  );
  return result;
}
type Evidence = Awaited<ReturnType<typeof raceImportIdentities>>;
function selectMatches(d: PastRaceDraft, facts: Evidence) {
  const matches = facts.flatMap(({ event: e, activity }) => {
    if (e.raceType === 'cycling') return [];
    const match = compareRace(d, e, activity);
    if (!match) return [];
    return [
      {
        ...match,
        revision: e.revision,
        id: e.id,
        title: e.title,
        date: e.date,
        raceType: e.raceType ?? 'trail',
      },
    ];
  });
  return matches.sort((a, b) => a.id.localeCompare(b.id));
}
function inspectRow(
  d: PastRaceDraft,
  access: Window,
  timezone: string,
  facts: Evidence,
  eligible: Activity[],
  agent?: Agent,
): PastRacePreview {
  const missing =
    'This evidence is unavailable or outside shared history. Check it with the owner.';
  if (!inside(d.date, access.races) || (d.sourceDate && !inside(d.sourceDate, access.races)))
    return blocked(
      d,
      agent ? missing : 'Only earlier dates belong here. Use Calendar for today or a future race.',
    );
  if (
    d.multiStageTotal ||
    /\b(?:stage[s]? total|multi[- ]stage total|total (?:of )?stages|cumul des étapes)\b/i.test(
      d.title,
    )
  )
    return blocked(
      d,
      'A multi-stage total cannot describe one race. Supply a separate row for each stage.',
    );
  if (d.activityId && !eligible.some((a) => a.id === d.activityId)) return blocked(d, missing);
  const relevant = eligible.filter(
    (a) =>
      a.id === d.activityId || formatDateInTimeZone(new Date(a.startedAt), timezone) === d.date,
  );
  const recordings = inside(d.date, access.activities)
    ? relevant.map((a) => source(a, timezone))
    : null;
  if (
    d.activityId &&
    !recordings?.some(
      (a) =>
        a.id === d.activityId && Math.abs(Date.parse(d.date) - Date.parse(a.localDate)) <= 86400000,
    )
  )
    return blocked(d, missing);
  const matches = selectMatches(d, facts);
  if (!matches.length && access.selection === 'selected')
    return blocked(
      d,
      'No match among the selected races. This selection cannot establish completeness or authorize creation.',
    );
  if (matches.some((m) => !inside(m.date, access.races)))
    return blocked(
      d,
      'Unable to verify this identity within the shared selection. Ask the owner to check it.',
    );
  const existing = matches.map(({ id, title, date, raceType, reason }) => ({
    id,
    title,
    date,
    raceType,
    reason,
  }));
  const certain = matches.filter((m) => m.certain);
  const warnings = recordingWarnings(d, recordings);
  const disposition =
    certain.length === 1
      ? 'existing'
      : certain.length > 1
        ? 'blocked'
        : matches.length || warnings.length
          ? 'ambiguous'
          : 'new';
  const reasons = [...new Set(matches.map((m) => m.reason)), ...warnings];
  if (!reasons.length) reasons.push('No matching race in the checked dates.');
  if (recordings?.length === 1)
    reasons.push('One possible recording. Using it as evidence will not link it.');
  if (recordings === null) reasons.push('Recording history not shared for this date.');
  if (certain.length > 1)
    reasons.push('Conflicting identities. Correct the source or reuse an existing race.');
  if (!inside(d.date, access.create))
    reasons.push(
      access.selection === 'selected'
        ? 'Selected race IDs cannot authorize new events.'
        : 'No creation permission for this date.',
    );
  const row: PastRacePreview = { draftRef: d.draftRef, disposition, existing, recordings, reasons };
  if (
    inside(d.date, access.create) &&
    (disposition === 'new' || (!agent && disposition === 'ambiguous'))
  ) {
    row.contextDigest = digest(
      canonical({
        draft: d,
        timezone,
        access,
        grant: agent?.grantId,
        row,
        events: matches.map((m) => [m.id, m.revision]),
        activities: relevant.map((a) => [a.id, a.revision]),
      }),
    );
  }
  return row;
}
export async function inspectPastRaces(tx: Transaction, body: unknown, agent?: Agent) {
  const { rows } = pastRaceQuerySchema.parse(body);
  const timezone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const today = todayInTimeZone(timezone);
  const access = windows(today, agent);
  const days = Array.from(
    new Set(
      rows
        .flatMap((d) => [-1, 0, 1].map((n) => addDays(d.date, n)))
        .filter((d) => inside(d, access.activities)),
    ),
  );
  const ids = access.activities ? rows.flatMap((d) => (d.activityId ? [d.activityId] : [])) : [];
  const eligible = (await activitiesOnRaceDates(tx, days, ids)).filter(
    (a) =>
      isRunningOrHiking(a) &&
      inside(a.localDate, access.activities) &&
      inside(formatDateInTimeZone(new Date(a.startedAt), timezone), access.activities),
  );
  const history = agent && historicalScope(agent.access)?.raceHistory;
  // Do not consult hidden events or import evidence in an agent read. Even a
  // changed disposition, reason or missing digest would disclose the match.
  const facts = access.races
    ? await raceImportIdentities(
        tx,
        rows.map((r) => r.date).filter((date) => inside(date, access.races)),
        eligible.map((a) => a.id),
        agent
          ? {
              ...access.races,
              raceIds: history?.raceIds ?? [],
              editions: !!history?.raceResults?.read,
            }
          : 'owner',
      )
    : [];
  const checked = rows.map((d, i) => {
    const row = inspectRow(d, access, timezone, facts, eligible, agent);
    if (row.disposition === 'blocked' || row.disposition === 'existing') return row;
    if (rows.slice(0, i).some((other) => !other.multiStageTotal && matchingIdentity(d, other)))
      return blocked(d, 'Repeated source in this list. Check the first row or correct this one.');
    if (rows.some((other, j) => i !== j && !other.multiStageTotal && other.date === d.date)) {
      row.reasons.push('Several rows share this date. Check each start and distance separately.');
      row.disposition = 'ambiguous';
      if (agent) delete row.contextDigest;
    }
    return row;
  });
  return pastRaceResponseSchema.parse({ today, timezone, windows: access, rows: checked });
}

export async function simulatePastRace(
  tx: Transaction,
  values: PastRaceDraft,
  expected: string,
  agent?: Agent & { ownerReview?: boolean },
  prior: EntityChange[] = [],
  distinct = false,
) {
  const {
    rows: [row],
    windows,
  } = await inspectPastRaces(tx, { rows: [values] }, agent);
  assert(
    row && inside(values.date, windows.create),
    'forbidden',
    'Approve Manage past races for this date and all races in the period.',
    403,
  );
  assert(
    row.disposition !== 'existing',
    'duplicate_race',
    'A matching race already exists. Refresh and reuse it.',
    409,
  );
  assert(
    row.disposition === 'new' || (!agent && row.disposition === 'ambiguous' && distinct),
    'uncertain_race',
    'Have the owner check this identity and any conflicting evidence first.',
    409,
  );
  assert(
    row.contextDigest === expected,
    'stale_context',
    'Refresh past-races and review the current sources and possible duplicates.',
    409,
  );
  // Owner review and Apply alone can reject on private evidence. An assistant
  // cannot probe the guard via preview, preflight, submission or status.
  if (agent?.ownerReview) {
    const privateFacts = await raceImportIdentities(
      tx,
      [values.date],
      values.activityId ? [values.activityId] : [],
      'owner',
    );
    assert(
      !selectMatches(values, privateFacts).length,
      'uncertain_race',
      'A possible duplicate needs your review. Check Race history before creating a separate race.',
      409,
    );
  }
  const state = await loadWorkspace(tx, undefined, { records: 'linked' });
  return {
    ...createPastRace(state, values, prior[0]?.id),
    evidence: { reasons: row.reasons, recordings: row.recordings },
  };
}
export function savePastRace(body: unknown) {
  const input = createPastRaceSchema.parse(body);
  return transaction((tx) =>
    idempotent(tx, input.idempotencyKey, { operation: 'create-past-race', ...input }, async () => {
      const result = await simulatePastRace(
        tx,
        input.values,
        input.contextDigest,
        undefined,
        [],
        input.confirmedDistinct,
      );
      const changeId = await persistAndAudit(tx, result.changes, 'Add past race', 'owner');
      await checkRetainedDemoWorkspace(tx);
      return { changeId, raceId: result.changes[0]!.id };
    }),
  );
}
export async function assertNoCourseDependents(tx: Transaction, id: string) {
  const [row] =
    await tx`select exists(select 1 from race_analysis.courses where race_id=${id}) as dependent`;
  assert(
    !row?.dependent,
    'undo_conflict',
    'A course or reference effort now depends on this race. Review it in Overview before undoing. No records changed.',
    409,
  );
}
