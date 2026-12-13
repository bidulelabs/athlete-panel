import { expect, it, vi } from 'vitest';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import type { Workout, WorkoutStep } from '@athlete-panel/contracts';
import {
  analyzeWorkout,
  convertWorkout,
  serializeRide,
} from '../../personal-plugins/cycling-zwo-export/convert';
import { fixedEffort, syntheticRide } from '../fixtures/cycling-zwo';

function file(overrides: Partial<Workout> = {}, ftp = 250) {
  const result = convertWorkout({ ...syntheticRide, ...overrides }, ftp);
  if (!result.ok) throw new Error(result.message);
  expect(XMLValidator.validate(result.file.xml)).toBe(true);
  return result.file;
}
function rejection(overrides: Partial<Workout>) {
  const result = convertWorkout({ ...syntheticRide, ...overrides }, 250);
  expect(result.ok).toBe(false);
  return !result.ok && result.message;
}
const repeat = (
  times: number,
  children = [fixedEffort] as Exclude<WorkoutStep, { kind: 'repeat' }>[],
): WorkoutStep => ({ kind: 'repeat', times, steps: children });
const parsed = (xml: string) =>
  new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '', trimValues: false }).parse(xml)
    .workout_file;

it('rounds only the preview band and preserves the exact ratios, XML and notes', () => {
  const result = analyzeWorkout(syntheticRide, 245);
  if (!result.ok) throw new Error('Expected a usable workout');
  const [warmup, fixed] = result.ride.segments;
  expect(warmup!.previewCue).toBe(
    'Warm-up · Ride at 73.5–89.8% FTP (180–220 W) · Find your cadence.',
  );
  expect(warmup!.effort).toMatchObject({ from: 180 / 245, to: 220 / 245 });
  expect(parsed(serializeRide(result.ride).xml).workout.FreeRide.textevent.message).toBe(
    'Warm-up · Ride at 73.469388–89.795918% FTP (180–220 W) · Find your cadence.',
  );
  expect(fixed!.previewCue).toBeUndefined();
});

it.each([
  [180, 180.01],
  [0.01, 2],
])('keeps precise preview bounds for %s to %s W', (min, max) => {
  const result = analyzeWorkout(
    { ...syntheticRide, steps: [{ ...fixedEffort, target: { kind: 'powerWatts', min, max } }] },
    245,
  );
  if (!result.ok) throw new Error('Expected a usable workout');
  expect(result.ride.segments[0]!.previewCue).toBeUndefined();
});

it('preserves order, FTP ratios, ranged free rides, each instruction and final recovery', () => {
  const before = structuredClone(syntheticRide);
  const { xml, hasRanges } = file();
  const root = parsed(xml);
  expect(root).toMatchObject({
    author: 'Athlete Panel',
    sportType: 'bike',
    name: syntheticRide.title,
    description: syntheticRide.notes,
  });
  expect(hasRanges).toBe(true);
  const blocks = new XMLParser({ preserveOrder: true, ignoreAttributes: false })
    .parse(xml)
    .find((n: Record<string, unknown>) => n.workout_file)
    .workout_file.find((n: Record<string, unknown>) => n.workout).workout;
  expect(blocks.map((b: Record<string, unknown>) => Object.keys(b)[0])).toEqual([
    'FreeRide',
    ...Array(5).fill('SteadyState'),
  ]);
  expect(root.workout.FreeRide).toMatchObject({
    Duration: '300',
    textevent: {
      timeoffset: '0',
      message: 'Warm-up · Ride at 72–88% FTP (180–220 W) · Find your cadence.',
    },
  });
  expect(
    root.workout.SteadyState.map(
      (b: { Duration: string; Power: string; textevent: { message: string } }) => [
        b.Duration,
        b.Power,
        b.textevent.message,
      ],
    ),
  ).toEqual([
    ['300', '0.8', 'Work · Hold steady.'],
    ['60', '0.48', 'Recovery · Easy spin.'],
    ['300', '0.8', 'Work · Hold steady.'],
    ['60', '0.48', 'Recovery · Easy spin.'],
    ['120', '0.8', 'Cool-down · Relax.'],
  ]);
  expect(syntheticRide).toEqual(before);
});
it('rounds cumulative boundaries across repeats and rejects a zero or unsafe duration', () => {
  const root = parsed(file({ steps: [repeat(4, [{ ...fixedEffort, durationSeconds: 1.5 }])] }).xml);
  expect(root.workout.SteadyState.map((b: { Duration: string }) => b.Duration)).toEqual([
    '2',
    '1',
    '2',
    '1',
  ]);
  for (const durationSeconds of [0.1, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity, -1, 0])
    expect(rejection({ steps: [{ ...fixedEffort, durationSeconds }] })).toMatch(/Step 1/);
});
it('accepts 250 expanded blocks and identifies the block that would exceed the limit', () => {
  const steps = [repeat(100), repeat(100), repeat(50)];
  expect(parsed(file({ steps }).xml).workout.SteadyState).toHaveLength(250);
  expect(rejection({ steps: [...steps, fixedEffort] })).toMatch(/Step 4.*250/);
});
it('rounds fifteen 7.3-second repeats to 110 seconds in the preview and XML', () => {
  const steps = [repeat(15, [{ ...fixedEffort, durationSeconds: 7.3 }])];
  const result = analyzeWorkout({ ...syntheticRide, steps }, 250);
  if (!result.ok) throw Error(result.issues[0]?.message);
  const { ride } = result;
  expect(ride.total).toBe(110);
  expect(ride.segments.at(-1)).toMatchObject({ occurrence: 15, start: 102, duration: 8 });
  const blocks: { Duration: string }[] = parsed(serializeRide(ride).xml).workout.SteadyState;
  expect(blocks.map((block) => Number(block.Duration))).toEqual(
    ride.segments.map((s) => s.duration),
  );
});
it.each([null, 'virtual_ride', 'indoor_cycling', 'mountain_biking'])(
  'supports the cycling group and subgroup %s',
  (sportSubgroup) => {
    expect(file({ sportSubgroup }).xml).toContain('<sportType>bike</sportType>');
  },
);
it.each([null, undefined, 0, 3001, -1, 0.5, NaN, Infinity])(
  'requires a valid FTP for %s',
  (ftp) => {
    expect(convertWorkout(syntheticRide, ftp)).toMatchObject({ ok: false, needsFtp: true });
  },
);
it('treats positive watt targets literally at the FTP boundaries', () => {
  for (const ftp of [1, 3000])
    for (const watts of [0.5, 3000]) {
      const target = { kind: 'powerWatts' as const, min: watts, max: watts };
      expect(
        parsed(file({ steps: [{ ...fixedEffort, target }] }, ftp).xml).workout.SteadyState.Power,
      ).toBe(String(watts / ftp));
    }
});
it('identifies invalid targets and endings inside repeat children', () => {
  const bad = [
    { target: null },
    { target: { kind: 'rpe', min: 2, max: 3 } },
    { target: { kind: 'heartRateBpm', min: 130, max: 140 } },
    ...[
      [NaN, 200],
      [20, Infinity],
      [-1, 100],
      [220, 180],
      [0, 0],
    ].map(([min, max]) => ({ target: { kind: 'powerWatts', min, max } })),
    { durationSeconds: null, distanceMeters: 50 },
    { durationSeconds: null },
    { distanceMeters: 500 },
  ];
  for (const invalid of bad)
    expect(
      rejection({
        steps: [
          fixedEffort,
          repeat(2, [fixedEffort, { ...fixedEffort, ...invalid } as typeof fixedEffort]),
        ],
      }),
    ).toMatch(/Step 2, child 2/);
});
it('offers Change to time on the lap-button field of a repeated step', () => {
  const lapStep = { ...fixedEffort, durationSeconds: null, endsOnLapButton: true };
  const steps = [fixedEffort, repeat(2, [fixedEffort, lapStep])];
  expect(analyzeWorkout({ ...syntheticRide, steps }, 250)).toMatchObject({
    ok: false,
    issues: [{ path: 'steps.1.steps.1.endsOnLapButton', fix: 'change-to-time' }],
  });
});
it('rejects unsupported workouts and malformed repeats as a whole', () => {
  for (const workout of [
    { kind: 'rest' as const, sport: null },
    { sport: 'running' },
    { sportSubgroup: 'trail_running' },
  ])
    expect(rejection(workout)).toMatch(/cycling workout/);
  expect(rejection({ steps: [] })).toMatch(/Add timed/);
  expect(rejection({ exercises: [{ name: 'Squat' }] })).toMatch(/strength/);
  for (const block of [
    repeat(1),
    repeat(101),
    repeat(2.5),
    repeat(2, []),
    repeat(2, Array(51).fill(fixedEffort)),
  ])
    expect(rejection({ steps: [block] })).toMatch(/Step 1/);
  expect(
    rejection({ steps: [{ kind: 'repeat', times: 2, steps: [repeat(2)] } as WorkoutStep] }),
  ).toMatch(/Step 1, child 1/);
});
it('round-trips Unicode and escaped XML text and reports unrepresentable characters at source', () => {
  const text = `Côte & café <90%> "台灣" '🚲'`;
  const root = parsed(
    file({ title: text, notes: text, steps: [{ ...fixedEffort, notes: text }] }).xml,
  );
  expect(root.name).toBe(text);
  expect(root.description).toBe(text);
  expect(root.workout.SteadyState.textevent.message).toBe('Work · ' + text);
  expect(file({ steps: [{ ...fixedEffort, notes: 'line\n\t2\r' }] }).xml).toContain(
    'line&#10;&#9;2&#13;',
  );
  expect(rejection({ title: 'bad\0' })).toMatch(/Workout title/);
  expect(rejection({ notes: '\ud800' })).toMatch(/Workout notes/);
  expect(rejection({ steps: [repeat(2, [{ ...fixedEffort, notes: '\uffff' }])] })).toMatch(
    /Step 1, child 1 instructions/,
  );
});
it.each([
  ['../../Côté / A:B', 'cote-a-b.zwo'],
  ['...', 'workout.zwo'],
  ['🚲', 'workout.zwo'],
  ['CON', 'workout-con.zwo'],
  ['a'.repeat(100), 'a'.repeat(80) + '.zwo'],
])('creates safe filenames for %s', (title, expected) => {
  expect(file({ title }).filename).toBe(expected);
});

it('releases each object URL after the click, including when a browser download fails', async () => {
  const { downloadZwo } = await import('../../personal-plugins/cycling-zwo-export/download');
  const anchor = { href: '', download: '', click: vi.fn(), remove: vi.fn() };
  const create = vi
    .spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first')
    .mockReturnValueOnce('blob:second');
  const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
  vi.useFakeTimers();
  vi.stubGlobal('document', { createElement: () => anchor, body: { appendChild: vi.fn() } });
  vi.stubGlobal('window', { setTimeout });
  try {
    const result = file();
    downloadZwo(result);
    expect(await (create.mock.calls[0]![0] as unknown as Blob).text()).toBe(result.xml);
    expect(anchor).toMatchObject({ href: 'blob:first', download: result.filename });
    anchor.click.mockImplementationOnce(() => {
      throw Error('Unavailable');
    });
    expect(() => downloadZwo(result)).toThrow('Unavailable');
    expect(anchor.remove).toHaveBeenCalledTimes(2);
    expect(revoke).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revoke.mock.calls).toEqual([['blob:first'], ['blob:second']]);
  } finally {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  }
});

it('exports the same prescription from a linked, completed workout', () => {
  const linked: Workout = {
    ...syntheticRide,
    completion: {
      status: 'completed',
      source: 'garmin',
      linkMethod: 'manual',
      activityId: '00000000-0000-4000-8000-000000000221',
      performedDate: '2030-01-09',
      durationSeconds: 6000,
      distanceMeters: 13000,
      notes: 'Private post-ride comment',
      reason: '',
      rpe: 6,
    },
  };
  const before = structuredClone(linked);
  expect(file(linked)).toEqual(file());
  expect(linked).toEqual(before);
});

it('uses the same elapsed times, powers and cues in the preview and XML for both ramp directions', () => {
  const ride = {
    ...syntheticRide,
    steps: [
      {
        ...fixedEffort,
        durationSeconds: 240,
        target: { kind: 'powerPercentFtp' as const, percent: 85 },
      },
      ...[
        [50, 75],
        [115, 60],
      ].map(([startPercent, endPercent]) => ({
        ...fixedEffort,
        durationSeconds: 480,
        target: {
          kind: 'powerRampPercentFtp' as const,
          startPercent: startPercent!,
          endPercent: endPercent!,
        },
      })),
    ],
  };
  const analysis = analyzeWorkout(ride, null);
  if (!analysis.ok) throw Error(analysis.issues[0]?.message);
  expect(analysis.ride.total).toBe(1200);
  expect(
    analysis.ride.segments.map((s) => [s.start, s.duration, s.effort.from, s.effort.to]),
  ).toEqual([
    [0, 240, 0.85, 0.85],
    [240, 480, 0.5, 0.75],
    [720, 480, 1.15, 0.6],
  ]);
  const xml = serializeRide(analysis.ride).xml;
  expect(XMLValidator.validate(xml)).toBe(true);
  const blocks = parsed(xml).workout;
  expect(blocks.SteadyState.Power).toBe('0.85');
  blocks.Ramp.forEach((block: Record<string, any>, i: number) => {
    const segment = analysis.ride.segments[i + 1]!;
    expect([
      Number(block.Duration),
      Number(block.PowerLow),
      Number(block.PowerHigh),
      block.textevent.message,
    ]).toEqual([segment.duration, segment.effort.from, segment.effort.to, segment.cue]);
  });
  expect(analyzeWorkout({ ...ride, steps: [...ride.steps, fixedEffort] }, null)).toMatchObject({
    ok: false,
    issues: [{ path: 'profile.ftpWatts' }],
  });
  expect(
    analyzeWorkout(
      {
        ...ride,
        steps: [
          repeat(2, [
            {
              ...fixedEffort,
              target: { kind: 'powerRampPercentFtp', startPercent: NaN, endPercent: 0 },
            },
          ]),
        ],
      },
      null,
    ),
  ).toMatchObject({
    ok: false,
    issues: [
      { path: 'steps.0.steps.0.target.startPercent' },
      { path: 'steps.0.steps.0.target.endPercent' },
    ],
  });
});

it('expands Zwift Tempo Trio into 25 minutes including the third recovery', async () => {
  const { tempoTrioSteps } = await import('../fixtures/cycling-zwo');
  const result = analyzeWorkout({ ...syntheticRide, steps: tempoTrioSteps }, 250);
  if (!result.ok) throw Error(result.issues[0]?.message);
  expect(result.ride.total).toBe(1500);
  expect(result.ride.segments.map((s) => s.start)).toEqual([
    0, 300, 540, 660, 900, 1020, 1260, 1380,
  ]);
  expect(result.ride.segments[6]).toMatchObject({ occurrence: 3, cue: 'Recovery · Easy spin.' });
});

it('points an agent to the missing percentage inside a repeated prescription', async () => {
  const { proposalSubmissionSchema } = await import('@athlete-panel/contracts');
  const result = proposalSubmissionSchema.safeParse({
    idempotencyKey: syntheticRide.id,
    contextDigest: '0'.repeat(64),
    summary: 'Zwift ride',
    commands: [
      {
        action: 'workout.create',
        values: {
          title: 'Ride',
          sport: 'cycling',
          schedule: syntheticRide.schedule,
          steps: [
            {
              kind: 'repeat',
              times: 2,
              steps: [{ kind: 'work', durationSeconds: 240, target: { kind: 'powerPercentFtp' } }],
            },
          ],
        },
      },
    ],
  });
  expect(result.success).toBe(false);
  if (!result.success)
    expect(result.error.issues[0]?.path).toEqual([
      'commands',
      0,
      'values',
      'steps',
      0,
      'steps',
      0,
      'target',
      'percent',
    ]);
});

it('picks the best saved cycling workout target for the Plugins guide', async () => {
  const { findCyclingWorkoutTarget } =
    await import('../../personal-plugins/cycling-zwo-export/guide');
  const { emptyWorkspace, profileSchema } = await import('@athlete-panel/contracts');
  const base = emptyWorkspace();
  expect(findCyclingWorkoutTarget(base, '2030-01-09')).toBeNull();
  const planId = '00000000-0000-4000-8000-000000000201';
  const datedPlanId = '00000000-0000-4000-8000-000000000202';
  const state = {
    ...base,
    profile: profileSchema.parse({
      id: 'owner',
      revision: 1,
      displayName: 'Alex',
      timezone: 'UTC',
      ftpWatts: 250,
    }),
    plans: [
      {
        id: planId,
        revision: 1,
        title: 'Undated cycling',
        description: '',
        startDate: null,
        phases: [],
      },
      {
        id: datedPlanId,
        revision: 1,
        title: 'Spring block',
        description: '',
        startDate: '2030-01-08',
        phases: [],
      },
    ],
    workouts: [
      {
        ...syntheticRide,
        id: '00000000-0000-4000-8000-000000000301',
        title: 'Run',
        sport: 'running' as const,
      },
      {
        ...syntheticRide,
        id: '00000000-0000-4000-8000-000000000302',
        title: 'Past ready ride',
        schedule: { kind: 'independent' as const, date: '2030-01-07' },
      },
      {
        ...syntheticRide,
        id: '00000000-0000-4000-8000-000000000303',
        title: 'Upcoming plan ride',
        schedule: { kind: 'plan' as const, planId: datedPlanId, day: 3 },
      },
      {
        ...syntheticRide,
        id: '00000000-0000-4000-8000-000000000304',
        title: 'Upcoming incompatible ride',
        schedule: { kind: 'independent' as const, date: '2030-01-09' },
        steps: [],
      },
      {
        ...syntheticRide,
        id: '00000000-0000-4000-8000-000000000305',
        title: 'Undated ride',
        schedule: { kind: 'plan' as const, planId, day: 1 },
      },
    ],
  };
  expect(findCyclingWorkoutTarget(state, '2030-01-09')).toEqual({
    id: '00000000-0000-4000-8000-000000000304',
    title: 'Upcoming incompatible ride',
    href: '/calendar?date=2030-01-09&workout=00000000-0000-4000-8000-000000000304',
    date: '2030-01-09',
  });
  expect(
    findCyclingWorkoutTarget(
      { ...state, workouts: [state.workouts[0]!, state.workouts[1]!, state.workouts[2]!] },
      '2030-01-09',
    ),
  ).toEqual({
    id: '00000000-0000-4000-8000-000000000303',
    title: 'Upcoming plan ride',
    href: '/calendar?date=2030-01-10&workout=00000000-0000-4000-8000-000000000303',
    date: '2030-01-10',
  });
  expect(
    findCyclingWorkoutTarget({ ...state, workouts: [state.workouts[4]!] }, '2030-01-09'),
  ).toEqual({
    id: '00000000-0000-4000-8000-000000000305',
    title: 'Undated ride',
    href: `/plans?plan=${planId}`,
    date: null,
  });
});
