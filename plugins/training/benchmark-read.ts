import {
  activityProviderLabel,
  benchmarkPageSchema,
  benchmarkQuerySchema,
  type Benchmark,
  type BenchmarkAttempt,
  type BenchmarkLink,
  type BenchmarkPage,
  type BenchmarkQuery,
  type HistoryScope,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import { readSnapshot, type Transaction } from '../../packages/host/src/db';
import { canonical, digest } from '../../packages/host/src/crypto';
import { assert } from '../../packages/host/src/errors';
import { benchmarkEfforts } from '../../instance/benchmark-recording';
import { loadWorkspace } from '../../instance/services';
import { benchmarkResults, powerExclusion } from './benchmark-results';
import { comparableStrength } from './strength-comparison';
import { effectiveDate, todayInTimeZone } from './dates';

export type BenchmarkAccess = { history: HistoryScope; grantId?: string };
const inSport = (h: HistoryScope | undefined, sport: string) =>
  !h?.benchmarks?.sports || h.benchmarks.sports.includes(sport);
const allowedDate = (h: HistoryScope, date: string) => (!h.from || date >= h.from) && date <= h.to;

export function benchmarkVisible(b: Benchmark, h?: HistoryScope) {
  return (
    inSport(h, b.sport) &&
    (!h ||
      b.protocols.every((p) =>
        p.metric === 'firstSet' ? h.includePerformedExercises : h.categories.includes('activities'),
      ))
  );
}

export async function benchmarkState(tx: Transaction, q: BenchmarkQuery) {
  return loadWorkspace(tx, undefined, {
    records: 'linked',
    activityIds: q.activityId ? [q.activityId] : [],
    benchmarkId: q.benchmarkId,
  });
}
function resolveSource(state: WorkspaceState, q: BenchmarkQuery, h?: HistoryScope) {
  const w = q.workoutId
    ? state.workouts.find((x) => x.id === q.workoutId)
    : state.workouts.find((x) => q.activityId && x.completion?.activityId === q.activityId);
  const aid = q.activityId ?? w?.completion?.activityId;
  const a = aid ? state.activities.find((x) => x.id === aid) : undefined;
  const date = a?.localDate ?? w?.completion?.performedDate ?? (w && effectiveDate(w, state.plans));
  const sport = a?.sport ?? w?.sport;
  if (!date || !sport || (q.workoutId && !w) || (aid && !a)) return;
  if (
    h &&
    (!h.benchmarks?.results ||
      !inSport(h, sport) ||
      !allowedDate(h, date) ||
      date > todayInTimeZone(state.profile?.timezone) ||
      (w &&
        (!w.completion ||
          w.completion.performedDate > todayInTimeZone(state.profile?.timezone) ||
          !allowedDate(h, w.completion.performedDate) ||
          (a && w.completion.activityId !== a.id) ||
          !w.sport ||
          !inSport(h, w.sport))) ||
      (a &&
        (!h.categories.includes('activities') ||
          (h.benchmarks.activityIds && !h.benchmarks.activityIds.includes(a.id)))))
  )
    return;
  return { w, a, date, sport };
}

async function evidence(tx: Transaction, r: NonNullable<ReturnType<typeof resolveSource>>) {
  const { w, a, date, sport } = r;
  const recorded = a ? await benchmarkEfforts(tx, a) : null;
  return {
    revision: digest(canonical({ workout: w && [w.id, w.revision], recording: recorded?.stamp })),
    date,
    sport,
    ...(w && { workoutId: w.id }),
    ...(a && { activityId: a.id }),
    efforts: recorded?.efforts ?? [],
  };
}

async function observe(
  tx: Transaction,
  state: WorkspaceState,
  b: Benchmark,
  l: BenchmarkLink,
  h?: HistoryScope,
): Promise<BenchmarkAttempt | undefined> {
  const { source: s, protocolVersion, attemptId } = l;
  const p = b.protocols[protocolVersion - 1]!;
  const r = resolveSource(state, s, h);
  if (!r) return;
  const { w, a, date, sport } = r;
  const e = await evidence(tx, r);
  const c = w?.completion;
  const effort = e.efforts.find((x) => x.lap === (s.lap ?? null));
  let durationSeconds = p.metric === 'firstSet' ? null : (effort?.durationSeconds ?? null);
  let value: number | null = null,
    setId: string | undefined;
  let exclusion: string | null =
    sport !== b.sport || (w && w.sport !== b.sport) || a?.sportResolution === 'unresolved'
      ? 'Different sport'
      : a?.trainerPartial || c?.status === 'partial'
        ? 'Partial attempt'
        : c?.status === 'skipped'
          ? 'Skipped'
          : w && !c
            ? 'Awaiting completion'
            : w && a && c?.activityId !== a.id
              ? 'Recording link changed'
              : null;
  let coverage = s.lap ? 'Lap ' + s.lap : 'Whole recording';
  if (p.metric === 'firstSet') {
    coverage = 'Performed set 1 · ' + p.loadKg + ' kg';
    const sets = c?.strengthSets?.[s.exerciseId!];
    if (!w || !c || !sets) exclusion ??= 'No performed sets';
    else {
      const row = comparableStrength(
        [
          {
            id: w.id,
            revision: w.revision,
            completion: { ...c, strengthSets: { [s.exerciseId!]: sets } },
          },
        ],
        { target: p.target },
        date,
        date,
        false,
      );
      const set = row.sessions[0]?.sets.find((x) => x.position === 1);
      if (!set) exclusion ??= row.excluded[0]?.reason ?? 'Missing first set';
      else {
        setId = set.setId;
        durationSeconds = set.durationSeconds;
        value = p.unit === 's' ? durationSeconds : set.reps;
        if (set.totalKg !== p.loadKg) exclusion ??= 'Different or unknown load';
        if (value === null) exclusion ??= 'Missing set measurement';
      }
    }
  } else if (!a || !effort) exclusion ??= s.lap ? 'Lap unavailable' : 'Link a recording';
  else if (p.metric === 'averagePower') {
    value = effort.averagePowerWatts;
    exclusion ??= powerExclusion(durationSeconds, value, p.durationSeconds);
  } else {
    value = durationSeconds;
    coverage += ' · ' + (effort.distanceMeters ?? 'Unknown') + ' m';
    if (!s.confirmedClimb) exclusion ??= 'Confirm the same climb and direction';
    if (!durationSeconds) exclusion ??= 'Missing elapsed time';
    if (
      !effort.distanceMeters ||
      Math.abs(effort.distanceMeters - p.distanceMeters) > p.distanceMeters * 0.05
    )
      exclusion ??= 'Different or missing climb distance';
  }
  return {
    ref: {
      benchmarkId: b.id,
      protocolVersion,
      attemptId,
      sourceRevision: e.revision,
      workoutId: w?.id,
      activityId: a?.id,
      lap: s.lap,
      exerciseId: s.exerciseId,
      setId,
    },
    date,
    source:
      p.metric === 'firstSet' ? 'Workout log' : a ? activityProviderLabel(a.provider) : 'Workout',
    coverage,
    ...(effort &&
      p.metric !== 'firstSet' && {
        bounds: {
          fromSeconds: effort.fromSeconds,
          fromMeters: effort.fromMeters,
          distanceMeters: effort.distanceMeters,
        },
      }),
    durationSeconds,
    value,
    unit: p.unit,
    eligible: !exclusion,
    exclusion,
    ownerPath:
      a && p.metric !== 'firstSet'
        ? '/activities?date=' + date + '&activity=' + a.id
        : '/calendar?date=' + date + '&workout=' + w!.id,
  };
}

export async function readBenchmarks(
  tx: Transaction,
  state: WorkspaceState,
  q: BenchmarkQuery,
  access?: BenchmarkAccess,
): Promise<BenchmarkPage> {
  const h = access?.history;
  const selected = state.benchmarks.filter(
    (b) => (!q.benchmarkId || b.id === q.benchmarkId) && benchmarkVisible(b, h),
  );
  assert(!q.benchmarkId || selected.length, 'forbidden', 'Choose a shared benchmark.', 403);
  const definitions = selected.map(({ links: _links, ...definition }) => definition);
  let results: BenchmarkPage['results'], source: BenchmarkPage['source'];
  if (q.activityId || q.workoutId) {
    const r = resolveSource(state, q, h);
    assert(
      r &&
        (!h || r.a || h.includePerformedExercises) &&
        (!q.activityId || !q.workoutId || r.w?.completion?.activityId === q.activityId),
      'forbidden',
      'Choose a shared workout or recorded effort.',
      403,
    );
    source = await evidence(tx, r);
  }
  if (q.benchmarkId && (!h || h.benchmarks?.results)) {
    const b = selected[0]!,
      attempts: BenchmarkAttempt[] = [];
    for (const l of b.links) {
      const a = await observe(tx, state, b, l, h);
      if (a) attempts.push(a);
    }
    results = benchmarkResults(b, attempts);
    if (!access && b.links.length > attempts.length)
      results.unavailable = b.links.length - attempts.length;
  }
  const page = { definitions, results, source };
  return benchmarkPageSchema.parse({
    ...page,
    contextDigest: digest(canonical({ access, q, page })),
  });
}
export function ownerBenchmarks(body: unknown) {
  const q = benchmarkQuerySchema.parse(body);
  return readSnapshot(async (tx) => readBenchmarks(tx, await benchmarkState(tx, q), q));
}
