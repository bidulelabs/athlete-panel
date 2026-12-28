import { assertConditionAccess, readConditions } from './effort-conditions';
import { startContrast, groupConditions } from './condition-measurements';
import {
  activityComparisonOptionsQuerySchema,
  activityComparisonPath,
  type BenchmarkAttemptRef,
  type ActivityComparisonEvidence,
  type ResolvedActivityAttempts,
  activityComparisonOptionsSchema,
  activityComparisonQuerySchema,
  activityComparisonResultSchema,
  comparisonVersion,
  historicalScope,
  type ActivitySamplesQuery,
  type ActivityComparisonOption,
  type ActivityComparisonQuery,
  type ComparisonSensor,
  type GrantScope,
} from '@athlete-panel/contracts';
import type { Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { isPublicDemo } from '../../packages/host/src/public-demo';
import { readRuntimePluginEnabled } from '../../packages/host/src/plugins';
import { loadProfile } from '../../instance/services';
import { activityRaceReferences } from '../training/public/server';
import { formatDateInTimeZone, todayInTimeZone } from '../training/public/shared';
import { readComparisonGrid } from './power-repository';
import { readComparisonTrack } from './track-points';
import { compareRecordings } from './compare-recordings';
import type { RecordingInput } from './comparison-trace';

type Agent = { grantId: string; access: GrantScope } | null;
const deny = 'Choose available recordings in the approved history and comparison selection.';
function authorized(condition: unknown): asserts condition {
  assert(condition, 'forbidden', deny, 403);
}
type Metadata = ActivityComparisonOption & {
  device: string | null;
  startedAt: string;
  elapsed: number | null;
  exactGrid: boolean;
  generation: string | null;
  route: string | null;
  streamStart: string | null;
};
async function scopeFor(tx: Transaction, access: GrantScope | null) {
  const history = access ? historicalScope(access) : null;
  if (access)
    authorized(
      !isPublicDemo() &&
        history?.categories.includes('activities') &&
        history.activityComparisons &&
        (await readRuntimePluginEnabled('activity-records', tx)) &&
        (await readRuntimePluginEnabled('agent-bridge', tx)),
    );
  const zone = (await loadProfile(tx))?.timezone ?? 'UTC';
  const today = todayInTimeZone(zone);
  const from = history?.from ?? '0001-01-01';
  const to = history && history.to < today ? history.to : today;
  const races = history?.raceHistory;
  const grant = history?.activityComparisons;
  const ids = grant && grant.recordings !== 'all' ? grant.recordings.map((r) => r.id) : null;
  return { history, zone, from, to, races, ids, grant };
}
type Scope = Awaited<ReturnType<typeof scopeFor>>;
type Filter = { ids?: string[]; sport?: string; exclude?: string; offset?: number };
async function available(tx: Transaction, s: Scope, filter: Filter) {
  // Use the visible identity, but never borrow measurements from a combined watch.
  const rows = await tx<
    Metadata[]
  >`select r.id,r.revision::text as revision,r.data->>'localDate' as date,
 r.data->>'startedAt' as "startedAt",r.data->>'sport' as sport,r.data->>'provider' as provider,
 ${s.grant ? tx`null` : tx`r.data->>'title'`} as title,
 coalesce(r.data#>>'{igpsport,deviceName}',r.data#>>'{appleHealth,recordingSource}') as device,
 (r.data->>'elapsedSeconds')::float8 as "elapsedSeconds",
 (r.data->>'provider'<>'igpsport' or coalesce((r.data#>>'{igpsport,exactSampleGrid}')::boolean,false)) as "exactGrid",
 (r.data->>'durationSeconds')::float8 as "durationSeconds",(r.data->>'distanceMeters')::float8 as "distanceMeters",
 p.xmin::text as generation,t.xmin::text as route,p.started_at as "streamStart",
 p.sample_seconds*(jsonb_array_length(p.watts)-1) as elapsed,
 (p.activity_id is not null or t.activity_id is not null) as recorded
 from activity_records.records r
 left join activity_records.power_streams p on p.activity_id=r.id
 left join activity_records.routes t on t.activity_id=r.id
 where r.kind='activity' and not r.deleted and r.data->>'localDate' between ${s.from} and ${s.to}
 and coalesce(r.data->>'sportResolution','resolved')<>'unresolved'
 and exists(select 1 from activity_records.visible_records v where v.kind='activity' and v.id=r.id)
 ${s.ids ? tx`and r.id=any(${s.ids}::text[])` : tx``}
 ${filter.ids ? tx`and r.id=any(${filter.ids}::text[])` : tx``}
 ${filter.exclude ? tx`and r.id<>${filter.exclude}` : tx``}
 ${filter.sport ? tx`and r.data->>'sport'=${filter.sport}` : tx``}
 order by recorded desc,r.data->>'startedAt' desc,r.id limit 50 offset ${filter.offset ?? 0}`;
  const links = await activityRaceReferences(
    tx,
    rows.map((r) => r.id),
  );
  const raceEnabled =
    links.length && s.grant ? await readRuntimePluginEnabled('race-analysis', tx) : false;
  const eligible = rows.flatMap((r) => {
    const refs = links.filter((l) => l.activity === r.id);
    const grant = s.races;
    const start = Date.parse(r.startedAt);
    const end = Math.max(
      start + 1000 * Math.max(r.elapsedSeconds ?? 0, r.durationSeconds ?? 0),
      new Date(r.streamStart ?? start).getTime() + 1000 * (r.elapsed ?? 0),
    );
    const until = formatDateInTimeZone(new Date(end), s.zone);
    if (
      s.grant &&
      (until > s.to ||
        formatDateInTimeZone(new Date(start), s.zone) < s.from ||
        (r.streamStart && formatDateInTimeZone(new Date(r.streamStart), s.zone) < s.from) ||
        refs.some(
          (l) =>
            !raceEnabled ||
            !grant?.read ||
            !grant.raceAnalysis?.intervals ||
            (grant.raceIds !== 'all' && !grant.raceIds.includes(l.id)) ||
            l.date !== r.date ||
            l.date < grant.from ||
            formatDateInTimeZone(new Date(r.streamStart ?? start), s.zone) < grant.from ||
            until > grant.to,
        ))
    )
      return [];
    const allowed = s.grant?.recordings;
    const sensors =
      allowed && allowed !== 'all' ? allowed.find((a) => a.id === r.id)!.sensors : s.grant?.sensors;
    const { id, date, sport, provider, durationSeconds, distanceMeters, recorded, title } = r;
    // A row replacement must invalidate an old link even when only samples changed.
    const revision = digest(
      canonical({ id, revision: r.revision, grid: r.generation, route: r.route, refs }),
    );
    const option: ActivityComparisonOption = {
      id,
      date,
      sport,
      provider,
      durationSeconds,
      ...(r.elapsedSeconds && { elapsedSeconds: r.elapsedSeconds }),
      distanceMeters,
      recorded,
      revision,
      ...(!s.grant && { title }),
    };
    return [
      {
        option,
        start,
        exactGrid: r.exactGrid,
        device: r.device,
        until,
        linked: !!refs.length,
        allows: (key: ComparisonSensor) =>
          !s.grant || !!(sensors?.includes(key) && (!refs.length || grant?.raceSensors?.intervals)),
      },
    ];
  });
  return Object.assign(eligible, { more: rows.length === 50 });
}

// A single-activity read inherits comparison selection, including linked race restrictions.
export async function sampleSelection(
  tx: Transaction,
  access: GrantScope,
  q: ActivitySamplesQuery,
) {
  const scope = await scopeFor(tx, access);
  const heart = q.streams.includes('heartRate');
  authorized(
    (!heart || scope.grant?.heartRateReadings) &&
      (!q.streams.includes('gps') || scope.grant?.gpsCoordinates) &&
      (!scope.ids || scope.ids.includes(q.id)),
  );
  const [recording] = await available(tx, scope, { ids: [q.id] });
  authorized(recording && (!heart || recording.allows('heartRate')));
  assert(
    recording.option.revision === q.revision,
    'stale_context',
    'Refresh the recording selection.',
    409,
  );
  return {
    recording,
    assertDates(first: number, last: number) {
      const from = formatDateInTimeZone(new Date(first), scope.zone);
      const to = formatDateInTimeZone(new Date(last), scope.zone);
      authorized(
        from >= scope.from &&
          to <= scope.to &&
          (!recording.linked || (from >= scope.races!.from && to <= scope.races!.to)),
      );
    },
  };
}

async function selectedOption(tx: Transaction, scope: Scope, id: string) {
  authorized(!scope.ids || scope.ids.includes(id));
  const [recording] = await available(tx, scope, { ids: [id] });
  authorized(recording);
  return recording.option;
}

// Supply this reader to an attempt resolver inside the same authenticated
// snapshot. Attempt revisions do not establish recording access or freshness.
export async function activityComparisonRevision(
  tx: Transaction,
  access: GrantScope | null,
  id: string,
) {
  const scope = await scopeFor(tx, access);
  return (await selectedOption(tx, scope, id)).revision;
}

// Intersect a benchmark series with recording, race, date and sensor access
// before Training resolves a single attempt. Do not return hidden counts.
export async function allowedAttemptRecordings(
  tx: Transaction,
  access: GrantScope,
  ids: string[],
  power: boolean,
) {
  const scope = await scopeFor(tx, access);
  const selected = [...new Set(ids)].filter((id) => !scope.ids || scope.ids.includes(id));
  const allowed: string[] = [];
  for (let i = 0; i < selected.length; i += 50) {
    const rows = await available(tx, scope, { ids: selected.slice(i, i + 50) });
    for (const r of rows) if (!power || r.allows('power')) allowed.push(r.option.id);
  }
  return allowed;
}

// Check the entire recording and sensor selection before Training reads attempt values.
export async function assertAttemptAccess(
  tx: Transaction,
  access: GrantScope,
  refs: readonly BenchmarkAttemptRef[],
  power: boolean,
) {
  const scope = await scopeFor(tx, access);
  const ids = refs.map((r) => r.activityId!);
  const choices = await available(tx, scope, { ids });
  authorized(
    ids.every((id) => choices.some((c) => c.option.id === id && (!power || c.allows('power')))),
  );
}

export async function activityComparisonOptions(tx: Transaction, body: unknown, agent: Agent) {
  const q = activityComparisonOptionsQuerySchema.parse(body);
  const s = await scopeFor(tx, agent?.access ?? null);
  authorized((!q.from || q.from >= s.from) && (!q.to || q.to <= s.to));
  s.from = q.from ?? s.from;
  s.to = q.to ?? s.to;
  const selected = q.id ? await selectedOption(tx, s, q.id) : undefined;
  const rows = [];
  // Apply the page boundary to authorized choices, including when a hidden
  // race or an overnight session falls inside a batch.
  let skip = ((q.page ?? 1) - 1) * 20;
  for (let offset = 0; rows.length < 21; offset += 50) {
    const batch = await available(tx, s, {
      exclude: q.id,
      sport: selected?.sport ?? q.sport,
      offset,
    });
    rows.push(...batch.slice(skip));
    skip = Math.max(0, skip - batch.length);
    if (!batch.more) break;
  }
  return activityComparisonOptionsSchema.parse({
    selected,
    options: rows.slice(0, 20).map((r) => r.option),
    more: rows.length > 20,
  });
}

async function resolve(tx: Transaction, s: Scope, q: ActivityComparisonQuery) {
  const ids = q.sources.map((r) => r.id);
  authorized(!s.ids || ids.every((id) => s.ids!.includes(id)));
  const options = await available(tx, s, { ids });
  const chosen = q.sources.map((r) => options.find((v) => v.option.id === r.id));
  authorized(chosen.every((v) => !!v));
  assert(
    chosen.every((v, i) => v.option.revision === q.sources[i]!.revision),
    'stale_context',
    'A recording changed. Refresh comparisons and request a new draft.',
    409,
  );
  const sensors = q.sensors.filter((k) => chosen.every((v) => v.allows(k)));
  if (q.metric === 'power' || q.metric === 'heartRate' || q.metric === 'cadence')
    authorized(sensors.includes(q.metric));
  // Check the whole selection before loading any sensor or calculating a single interval.
  const routes = [];
  for (const { option, linked } of chosen) {
    const [route] = await tx<
      { gpx: string }[]
    >`select gpx from activity_records.routes where activity_id=${option.id}`;
    const fixes = route ? readComparisonTrack(route.gpx) : [];
    if (s.grant && fixes.length) {
      const times = fixes.flatMap((f) => (f.time === null ? [] : [f.time]));
      if (times.length) {
        const first = formatDateInTimeZone(
          new Date(times.reduce((a, b) => Math.min(a, b))),
          s.zone,
        );
        const last = formatDateInTimeZone(new Date(times.reduce((a, b) => Math.max(a, b))), s.zone);
        authorized(
          first >= s.from &&
            last <= s.to &&
            (!linked || (first >= s.races!.from && last <= s.races!.to)),
        );
      }
    }
    routes.push(fixes);
  }
  const records: RecordingInput[] = [];
  for (const [i, { option, start, device, exactGrid }] of chosen.entries()) {
    const grid = exactGrid ? await readComparisonGrid(tx, option.id, sensors) : null;
    const metered = !!(
      sensors.includes('power') &&
      (await tx`select 1 from activity_records.power_curves where activity_id=${option.id}`).length
    );
    records.push({ option, start, device, grid, fixes: routes[i]!, metered });
  }
  return { query: { ...q, sensors }, records };
}

type VerifiedProtocol = NonNullable<ActivityComparisonEvidence['protocol']> &
  Pick<ResolvedActivityAttempts, 'measurements'>;
export async function readActivityComparison(
  tx: Transaction,
  body: unknown,
  agent: Agent,
  verified?: VerifiedProtocol,
) {
  const request = activityComparisonQuerySchema.parse(body);
  const scope = await scopeFor(tx, agent?.access ?? null);
  if (request.conditions && agent) await assertConditionAccess(tx, agent.access);
  const { query, records } = await resolve(tx, scope, request);
  const pages = [];
  if (request.conditions)
    for (const { id } of request.sources)
      pages.push(await readConditions(tx, { kind: 'activity', id }, agent));
  if (verified)
    records.forEach((r, i) => {
      r.protocol = verified.measurements[i];
    });
  const output = compareRecordings(query, records, !agent);
  const { result, intervals } = output;
  const metric = result.pairs.map((p) => p.rows.find((r) => r.metric === query.metric)!);
  const observations = intervals.map(({ id, date, bounds, distanceExclusion, exclusions }) => {
    const baseline = id === query.baselineId;
    const row = baseline ? metric[0]! : metric[result.pairs.findIndex((p) => p.id === id)]!;
    return {
      id,
      date,
      bounds,
      value: baseline ? row.baseline : row.value,
      exclusion: baseline
        ? row.baseline === null
          ? (distanceExclusion ?? exclusions[0] ?? row.exclusion)
          : null
        : row.exclusion,
    };
  });
  const protocol = verified && {
    attempts: verified.attempts,
    stamp: verified.stamp,
    protocolRevision: verified.protocolRevision,
  };
  if (protocol) {
    output.ownerPath = activityComparisonPath({
      attempts: protocol.attempts,
      stamp: protocol.stamp,
    });
    for (const source of result.sources) source.ownerPath = output.ownerPath;
  }
  const conditions = query.conditions
    ? groupConditions(query.conditions, pages, observations)
    : undefined;
  const evidence = {
    ...(conditions && { conditions }),
    ...(protocol && { protocol }),
    version: comparisonVersion,
    query,
    observations,
    unit: metric[0]!.unit,
    digest: digest(
      canonical({
        grantId: agent?.grantId,
        scope: scope.history,
        conditions,
        protocol,
        query,
        result,
        intervals,
      }),
    ),
  };
  return activityComparisonResultSchema.parse({ ...output, evidence });
}

export async function conditionContrast(tx: Transaction, body: unknown) {
  const query = activityComparisonQuerySchema.parse(body);
  if (
    query.sources.length !== 2 ||
    query.metric !== 'elapsed' ||
    query.window ||
    query.sources.some((s) => s.from !== 0)
  )
    return null;
  const result = await readActivityComparison(tx, { ...query, sensors: [] }, null);
  const row = result.result.pairs[0]?.rows.find((r) => r.metric === 'elapsed');
  if (!row || row.exclusion || row.delta === null) return null;
  const current = query.sources.find((s) => s.id !== query.baselineId)!;
  return startContrast(
    await readConditions(tx, { kind: 'activity', id: current.id }, null),
    await readConditions(tx, { kind: 'activity', id: query.baselineId }, null),
    row.delta,
  );
}
