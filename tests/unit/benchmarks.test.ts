import { randomUUID } from 'node:crypto';
import {
  agentProposalCommandsSchema,
  benchmarkCommandSchema,
  benchmarkSchema,
  benchmarkProtocolSchema,
  emptyWorkspace,
} from '@athlete-panel/contracts';
import { applyCommands } from '../../plugins/training/engine';
import { describe, expect, it } from 'vitest';
import { indoorPower, powerAttempt } from '../fixtures/benchmarks';
import { benchmarkResults, powerExclusion } from '../../plugins/training/benchmark-results';

describe('measured benchmark history', () => {
  it('uses the previous eligible 20 minutes, counts each recording once and never estimates FTP', () => {
    const latest = powerAttempt(16, 210);
    const short = powerAttempt(9, 218, 1112);
    expect(powerExclusion(short.durationSeconds, short.value, 1200)).toBe('01:28 short of 20 min');
    const page = benchmarkResults(indoorPower, [powerAttempt(2, 200), short, latest, latest]);
    expect(page.improved).toBe(true);
    expect(benchmarkResults(indoorPower, [latest]).improved).toBeNull();
    expect(benchmarkResults(indoorPower, [powerAttempt(2, 210), latest]).improved).toBe(false);
    expect(page.change).toMatchObject({
      delta: 10,
      percent: 5,
      unit: 'W',
      value: 210,
      baseline: 200,
    });
    expect(page.attempts.filter((a) => a.eligible)).toHaveLength(2);
    expect(benchmarkResults(indoorPower, [powerAttempt(2, 0), latest]).change?.percent).toBeNull();
    expect(benchmarkResults(indoorPower, [latest]).change).toBeNull();
    const next = {
      ...indoorPower,
      protocols: [...indoorPower.protocols, ...indoorPower.protocols],
    };
    expect(benchmarkResults(next, [latest]).latestId).toBeNull();
  });
});

it('bounds protocol versions, linked attempts and repeat dates before mutating workouts', () => {
  const protocol = indoorPower.protocols[0]!;
  const link = () => ({
    attemptId: randomUUID(),
    protocolVersion: 1,
    source: { activityId: randomUUID() },
  });
  const full = {
    ...indoorPower,
    protocols: Array.from({ length: 100 }, () => protocol),
    links: Array.from({ length: 1000 }, link),
  };
  expect(benchmarkSchema.safeParse(full).success).toBe(true);
  for (const overflow of [
    { protocols: [...full.protocols, protocol] },
    { links: [...full.links, link()] },
  ])
    expect(benchmarkSchema.safeParse({ ...full, ...overflow }).success).toBe(false);
  const state = { ...emptyWorkspace(), benchmarks: [full] };
  const existing = { id: full.id, expectedRevision: 1 };
  const repeat = (n: number) => ({
    action: 'benchmark.schedule' as const,
    ...existing,
    tests: Array.from({ length: n }, (_, i) => ({
      date: '2098-01-' + String(i + 1).padStart(2, '0'),
      workoutId: randomUUID(),
      attemptId: randomUUID(),
    })),
  });
  const actor = { actor: 'owner' as const };
  expect(() =>
    applyCommands(state, [{ action: 'benchmark.revise', ...existing, protocol }], actor),
  ).toThrow(/version limit/);
  expect(() =>
    applyCommands(
      state,
      [
        {
          action: 'benchmark.attach',
          ...existing,
          attemptId: randomUUID(),
          source: { activityId: randomUUID() },
        },
      ],
      actor,
    ),
  ).toThrow(/attempt limit/);
  expect(() =>
    applyCommands(
      { ...state, benchmarks: [{ ...full, links: full.links.slice(1) }] },
      [repeat(2)],
      actor,
    ),
  ).toThrow(/attempt limit/);
  const atLimit = applyCommands(
    { ...state, benchmarks: [{ ...full, links: full.links.slice(12) }] },
    [repeat(12)],
    actor,
  );
  expect(atLimit.state.workouts).toHaveLength(12);
  expect(atLimit.state.benchmarks[0]?.links).toHaveLength(1000);
  expect(benchmarkCommandSchema.safeParse(repeat(13)).success).toBe(false);
  expect(agentProposalCommandsSchema.safeParse([repeat(13)]).success).toBe(false);
  expect(state.workouts).toEqual([]);
});

it('rejects contradictory first-set equipment and climb confirmation on exercise sources', () => {
  const base = { metric: 'firstSet', timing: 'performed', unit: 'reps', direction: 'higher' };
  const target = { name: 'Lunge', measure: 'reps', perSide: false };
  for (const protocol of [
    {
      ...base,
      loadKg: 0,
      target: {
        ...target,
        loadKind: 'bodyweight',
        equipment: [{ equipmentId: 'dumbbells', unitWeightKg: 6 }],
      },
    },
    {
      ...base,
      loadKg: 12,
      target: { ...target, loadKind: 'external', equipment: [{ equipmentId: 'bodyweight' }] },
    },
  ])
    expect(benchmarkProtocolSchema.safeParse(protocol).success).toBe(false);
  const c = {
    action: 'benchmark.attach',
    id: randomUUID(),
    attemptId: randomUUID(),
    expectedRevision: 1,
  };
  const source = { workoutId: randomUUID(), exerciseId: 'slot-1' };
  expect(benchmarkCommandSchema.safeParse({ ...c, source }).success).toBe(true);
  for (const activityId of [undefined, randomUUID()]) {
    const invalid = { ...c, source: { ...source, activityId, confirmedClimb: true } };
    expect(benchmarkCommandSchema.safeParse(invalid).success).toBe(false);
    expect(agentProposalCommandsSchema.safeParse([invalid]).success).toBe(false);
  }
});
