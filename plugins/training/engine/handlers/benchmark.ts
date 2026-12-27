import { isDeepStrictEqual } from 'node:util';
import {
  benchmarkLimits,
  strengthExerciseId,
  type BenchmarkCommand,
  type BenchmarkLink,
  type BenchmarkProtocol,
  type EntityChange,
  type WorkspaceState,
} from '@athlete-panel/contracts';
import type { CommandContext } from '../context';
import { fail } from '../errors';
import { handleWorkout } from './workout';
import { matchesStrengthTarget } from '../../strength-comparison';
import { effectiveDate } from '../../dates';

function checkProtocol(p: BenchmarkProtocol, sport: string) {
  if (p.metric === 'averagePower' && sport !== 'cycling')
    fail('INVALID_PROTOCOL', 'Choose cycling for a power test.');
}

export function handleBenchmark(context: CommandContext, c: BenchmarkCommand) {
  const { state, get, createId } = context;
  if (c.action === 'benchmark.define') {
    checkProtocol(c.protocol, c.sport);
    state.benchmarks.push({
      id: createId(c.id),
      name: c.name,
      sport: c.sport,
      revision: 1,
      protocols: [c.protocol],
      links: [],
    });
    return;
  }
  const b = get(state.benchmarks, c.id, c.expectedRevision);
  const p = b.protocols.at(-1)!;
  if (c.action === 'benchmark.revise') {
    checkProtocol(c.protocol, b.sport);
    if (c.protocol.metric !== p.metric)
      fail('INVALID_PROTOCOL', 'Use another benchmark for a different measure.');
    if (b.protocols.length >= benchmarkLimits.versions)
      fail('BENCHMARK_LIMIT', 'This benchmark has reached its protocol version limit.');
    b.protocols.push(c.protocol);
    return;
  }
  if (c.action === 'benchmark.detach') {
    const index = b.links.findIndex((l) => l.attemptId === c.attemptId);
    if (index < 0) fail('NOT_FOUND', 'Refresh benchmark history.');
    b.links.splice(index, 1);
    return;
  }
  if (c.action === 'benchmark.schedule' && c.tests.length > benchmarkLimits.tests)
    fail('BENCHMARK_LIMIT', 'Choose fewer repeat dates.');
  const newLinks = c.action === 'benchmark.schedule' ? c.tests.length : 1;
  if (b.links.length + newLinks > benchmarkLimits.links)
    fail('BENCHMARK_LIMIT', 'This benchmark would exceed its attempt limit.');
  function attach(attemptId: string, source: BenchmarkLink['source']) {
    const w = state.workouts.find((x) => x.id === source.workoutId);
    const a = state.activities.find((x) => x.id === source.activityId);
    if (
      (source.workoutId && (!w || w.sport !== b.sport)) ||
      (source.activityId && (!a || a.sport !== b.sport || a.sportResolution === 'unresolved')) ||
      (w && a && w.completion?.activityId !== a.id)
    )
      fail('INVALID_SOURCE', 'Choose a matching workout or recording.');
    if (p.metric === 'firstSet') {
      const exercise = w?.exercises?.find((e, i) => strengthExerciseId(e, i) === source.exerciseId);
      if (
        !exercise ||
        !matchesStrengthTarget(exercise, p.target) ||
        source.confirmedClimb ||
        source.lap ||
        source.activityId
      )
        fail('INVALID_SOURCE', 'Choose the matching exercise, equipment and counting convention.');
    } else if (
      source.exerciseId ||
      (source.confirmedClimb && (p.metric !== 'climbTime' || !source.activityId))
    )
      fail('INVALID_SOURCE', 'Choose an effort for this protocol.');
    if (
      state.benchmarks.some((x) => x.links.some((l) => l.attemptId === attemptId)) ||
      b.links.some(
        (l) =>
          (source.workoutId && source.workoutId === l.source.workoutId) ||
          (source.activityId && source.activityId === l.source.activityId),
      )
    )
      fail(
        'ALREADY_LINKED',
        'This attempt is already tracked. Detach it before changing the source.',
      );
    b.links.push({ attemptId, protocolVersion: b.protocols.length, source });
  }
  if (c.action === 'benchmark.attach') return attach(c.attemptId, c.source);
  for (const test of c.tests) {
    handleWorkout(context, {
      action: 'workout.create',
      values: {
        id: test.workoutId,
        title: b.name,
        sport: b.sport,
        schedule: { kind: 'independent', date: test.date },
        durationSeconds: p.metric === 'averagePower' ? p.durationSeconds : null,
        distanceMeters: p.metric === 'climbTime' ? p.distanceMeters : null,
        order: 10000,
        steps: [],
        notes: '',
        ...(p.metric === 'firstSet' && {
          exercises: [{ ...p.target, weightKg: p.loadKg, sets: 1 }],
        }),
      },
    });
    attach(test.attemptId, {
      workoutId: test.workoutId,
      ...(p.metric === 'firstSet' && { exerciseId: 'slot-1' }),
    });
  }
}

// Plan moves, deletions and log replacements must not become an alternative
// agent route for moving or changing a benchmark without its own reviewed scope.
export function guardTrackedWorkouts(
  before: WorkspaceState,
  after: WorkspaceState,
  changes: EntityChange[],
) {
  const workouts = new Map(after.workouts.map((w) => [w.id, w]));
  const changed = new Set(
    changes.filter((c) => c.entity === 'workout' || c.entity === 'plan').map((c) => c.id),
  );
  for (const w of before.workouts) {
    if (!changed.has(w.id) && !(w.schedule.kind === 'plan' && changed.has(w.schedule.planId)))
      continue;
    const n = workouts.get(w.id);
    if (
      !before.benchmarks.some((b) =>
        b.links.some(
          ({ source: s }) =>
            s.workoutId === w.id || (s.activityId && s.activityId === w.completion?.activityId),
        ),
      )
    )
      continue;
    if (
      !n ||
      effectiveDate(w, before.plans) !== effectiveDate(n, after.plans) ||
      n.sport !== w.sport ||
      !isDeepStrictEqual([w.exercises, w.completion], [n.exercises, n.completion])
    )
      fail('FORBIDDEN', 'Review tracked workout and recording changes with the owner.');
  }
}
