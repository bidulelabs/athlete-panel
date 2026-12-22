import { describe, expect, it, vi } from 'vitest';
import { workoutSchema } from '@athlete-panel/contracts';
import { toHubProgram, type HubProgram } from '../../plugins/coros/hub-export';
import { findScheduled, removeScheduled, scheduleProgram } from '../../plugins/coros/hub-schedule';
import { createCorosClient, passwordDigest, type CorosReader } from '../../plugins/coros/transport';
import { signCourse, toCorosCourse } from '../../plugins/coros/workout-export';

const workout = (values: Record<string, unknown>) =>
  workoutSchema.parse({
    id: '10000000-0000-4000-8000-000000000001',
    revision: 1,
    title: 'Session',
    schedule: { kind: 'independent', date: '2026-12-20' },
    ...values,
  });

const program = (values: Record<string, unknown>, ftp: number | null = null) => {
  const result = toHubProgram(workout(values), ftp);
  if (!('program' in result)) throw new Error(result.unsupported);
  return result.program;
};

describe('COROS Training Hub programs', () => {
  it('sends strength exercises with sets, repetitions, load and rest', () => {
    const result = program({
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      exercises: [
        { name: 'Back squat', sets: 4, repetitions: '6-8', weightKg: 60, restSeconds: 120 },
        { name: 'Plank', sets: 3 },
      ],
    });
    expect(result).toMatchObject({ sportType: 4, pbVersion: 2, exerciseNum: 2, totalSets: 7 });
    expect(result.exercises[0]).toMatchObject({
      id: '1',
      name: 'Back squat',
      sportType: 4,
      sets: 4,
      targetType: 3,
      targetValue: 8,
      restType: 1,
      restValue: 120,
      intensityType: 1,
      intensityValue: 60_000,
    });
    expect(result.exercises[1]).toMatchObject({ targetType: 1, restType: 3, intensityValue: 0 });
    expect(result.overview).toContain('Back squat 4 x 6-8 60 kg');
  });

  it('keeps the notes of the workout and of its exercises out of what COROS receives', () => {
    const result = program({
      sport: 'fitness_equipment',
      sportSubgroup: 'strength_training',
      notes: 'Private: knee pain',
      exercises: [{ name: 'Plank', sets: 3, instructions: 'Private: stop if it hurts' }],
    });
    expect(result.overview).toBe('Plank');
    expect(JSON.stringify(result)).not.toContain('Private');
  });

  it('sends pool swims in whole lengths of a 25 m pool, with repeats as groups', () => {
    const result = program({
      sport: 'swimming',
      sportSubgroup: 'lap_swimming',
      steps: [
        { kind: 'warmup', distanceMeters: 210 },
        {
          kind: 'repeat',
          times: 6,
          steps: [
            { kind: 'work', distanceMeters: 100 },
            { kind: 'recovery', durationSeconds: 20 },
          ],
        },
      ],
    });
    expect(result).toMatchObject({ sportType: 3, poolLength: 2500, poolLengthId: 1 });
    expect(result.exercises.map((row) => [row.id, row.groupId, row.isGroup])).toEqual([
      ['1', '0', false],
      ['2', '0', true],
      ['3', '2', false],
      ['4', '2', false],
    ]);
    expect(result.exercises[0]).toMatchObject({
      targetType: 5,
      targetValue: 20_000,
      targetDisplayUnit: 2,
      intensityType: 5,
    });
    expect(result.exercises[1]).toMatchObject({ sets: 6, originId: '2' });
    expect(result.exercises[3]).toMatchObject({ exerciseType: 4, targetType: 2, targetValue: 20 });
    expect(result.exerciseNum).toBe(3);
  });

  it('sends trail runs on time as trail runs, with heart rate and pace targets', () => {
    const result = program({
      sport: 'running',
      sportSubgroup: 'trail_running',
      steps: [
        {
          kind: 'work',
          durationSeconds: 1800,
          target: { kind: 'heartRateBpm', min: 140, max: 155 },
        },
        {
          kind: 'work',
          durationSeconds: 600,
          target: { kind: 'paceSecondsPerKilometer', min: 300, max: 330 },
        },
      ],
    });
    expect(result).toMatchObject({ sportType: 5, pbVersion: 4 });
    expect(result.exercises[0]).toMatchObject({
      targetType: 2,
      targetValue: 1800,
      intensityType: 2,
      hrType: 2,
      intensityValue: 140,
      intensityValueExtend: 155,
    });
    expect(result.exercises[1]).toMatchObject({
      intensityType: 3,
      intensityValue: 300_000,
      intensityValueExtend: 330_000,
    });
  });

  it('leaves to the MCP what it takes, and refuses what COROS cannot plan', () => {
    const refused = (values: Record<string, unknown>) =>
      'unsupported' in toHubProgram(workout(values), null);
    expect(refused({ sport: 'running', durationSeconds: 3600 })).toBe(true);
    expect(
      refused({ sport: 'running', sportSubgroup: 'trail_running', distanceMeters: 20_000 }),
    ).toBe(true);
    expect(refused({ sport: 'swimming', sportSubgroup: 'open_water_swimming' })).toBe(true);
    expect(refused({ sport: 'fitness_equipment', sportSubgroup: 'yoga' })).toBe(true);
  });
});

function fakeHub(calendars: unknown[]) {
  const reads = [...calendars];
  return {
    get: vi.fn(async () => reads.shift()),
    post: vi.fn(),
    write: vi.fn(async () => null),
    userId: async () => '1',
  } satisfies CorosReader;
}

describe('COROS Training Hub calendar', () => {
  const swim = { sportType: 3, pbVersion: 2, name: 'Swim', exercises: [] } as HubProgram;

  it('adds after the highest entry of the day and reads back its identifiers', async () => {
    const hub = fakeHub([
      { id: '77', maxIdInPlan: '3', entities: [] },
      { id: '77', maxIdInPlan: 4, entities: [{ idInPlan: 4, planProgramId: '9' }] },
    ]);
    await expect(scheduleProgram(hub, '2026-12-20', swim)).resolves.toEqual({
      planId: '77',
      idInPlan: '4',
      planProgramId: '9',
    });
    expect(hub.get).toHaveBeenCalledWith('/training/schedule/query', {
      startDate: '20261220',
      endDate: '20261220',
      supportRestExercise: 1,
    });
    expect(hub.write).toHaveBeenCalledWith('/training/schedule/update', {
      entities: [{ happenDay: '20261220', idInPlan: 4, sortNoInSchedule: 1 }],
      programs: [{ ...swim, idInPlan: 4 }],
      versionObjects: [{ id: 4, status: 1 }],
      pbVersion: 2,
    });
  });

  it('fails when the new entry does not show on the calendar', async () => {
    const hub = fakeHub([
      { id: '77', maxIdInPlan: 0 },
      { id: '77', entities: [] },
    ]);
    await expect(scheduleProgram(hub, '2026-12-20', swim)).rejects.toThrow(/calendar/);
  });

  const overview = 'Easy run, sent by athlete-panel. Ref. 1a2b3c4d.';
  const sentRun = { idInPlan: 2, name: 'Easy run', overview };
  const entities = [{ idInPlan: '2', planProgramId: '5' }];

  it('finds MCP entries and deletes with status 3', async () => {
    const hub = fakeHub([
      { id: '77', entities, programs: [sentRun] },
      { id: '77', entities: [] },
    ]);
    const ref = await findScheduled(hub, '2026-12-20', '2', '1a2b3c4d');
    expect(ref).toEqual({ planId: '77', idInPlan: '2', planProgramId: '5' });
    await expect(findScheduled(hub, '2026-12-21', '2', '1a2b3c4d')).resolves.toBeNull();
    await removeScheduled(hub, ref!);
    expect(hub.write).toHaveBeenCalledWith('/training/schedule/update', {
      versionObjects: [{ id: '2', planProgramId: '5', planId: '77', status: 3 }],
      pbVersion: 2,
    });
  });

  it.each([
    ['has another code', [{ ...sentRun, overview: overview.replace('1a', '2b') }]],
    ['has no code', [{ ...sentRun, overview: 'Easy run, sent by athlete-panel.' }]],
    ['has no description', [{ idInPlan: 2, name: 'Easy run' }]],
    ['is another entry of the day', [{ ...sentRun, idInPlan: 3 }]],
    ['is not described', undefined],
    ['is described in another shape', { 2: sentRun }],
  ])('does not take an entry for one of ours when it %s', async (_case, programs) => {
    const hub = fakeHub([{ id: '77', entities, programs }]);
    await expect(findScheduled(hub, '2026-12-20', '2', '1a2b3c4d')).resolves.toBeNull();
  });

  it('recognises what the MCP was sent for a long title', async () => {
    const title = `${'Long run '.repeat(11)} and more`;
    const result = toCorosCourse(workout({ title, sport: 'running', durationSeconds: 1800 }), null);
    if (!('course' in result)) throw new Error(result.unsupported);
    const { courseDescription } = signCourse(result.course, '1a2b3c4d');
    const programs = [{ idInPlan: 2, overview: courseDescription }];
    const hub = fakeHub([{ id: '77', entities, programs }]);
    await expect(findScheduled(hub, '2026-12-20', '2', '1a2b3c4d')).resolves.not.toBeNull();
  });

  it('sends calendar writes as JSON bodies and refuses other endpoints', async () => {
    const bodies: unknown[] = [];
    const fetch = vi.fn(async (url: URL | string, init?: RequestInit) => {
      bodies.push(JSON.parse(String(init?.body)));
      const path = new URL(String(url)).pathname;
      const data = path === '/account/login' ? { accessToken: 't', userId: '1' } : null;
      return new Response(JSON.stringify({ result: '0000', data }));
    });
    const client = createCorosClient({
      credentials: { email: 'a@example.test', passwordMd5: passwordDigest('x'), region: 'eu' },
      fetch: fetch as typeof globalThis.fetch,
      requestIntervalMs: 0,
      sleep: async () => undefined,
    });
    await client.write('/training/schedule/update', { pbVersion: 2 });
    expect(bodies[1]).toEqual({ pbVersion: 2 });
    await expect(client.write('/training/program/delete', ['1'])).rejects.toThrow(/not allowed/);
  });
});
