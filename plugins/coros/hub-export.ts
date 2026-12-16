import { createHash } from 'node:crypto';
import type { Workout, WorkoutStep } from '@athlete-panel/contracts';
import { endsOnTime } from './workout-export';

/**
 * Workouts the COROS MCP refuses (strength, pool swimming, trail running on time), translated
 * to the Training Hub program format. Field names and defaults copy the blank programs of the
 * training.coros.com workout editor, so the watch reads them like ones made there.
 */
type HubSport = 3 | 4 | 5;
type Interval = Extract<WorkoutStep, { kind: 'warmup' | 'work' | 'recovery' | 'cooldown' }>;
export type HubExercise = Record<string, string | number | boolean | number[]>;
export type HubProgram = Record<string, unknown> & {
  sportType: HubSport;
  pbVersion: number;
  name: string;
  exercises: HubExercise[];
};
export type HubResult = { program: HubProgram } | { unsupported: string };
type StrengthExercise = NonNullable<Workout['exercises']>[number];

const STRENGTH_ORIGIN = '426109589008859136';
/** Catalog entries of the editor's blank programs, per step kind. */
const CATALOG = {
  warmup: { exerciseType: 1, name: 'T1120', originId: '425895398452936705' },
  work: { exerciseType: 2, name: 'T3001', originId: '426109589008859136' },
  recovery: { exerciseType: 4, name: 'T1123', originId: '425895398452936705' },
  cooldown: { exerciseType: 3, name: 'T1122', originId: '425895456971866112' },
} as const;
const RUN_OVERVIEW = {
  warmup: 'sid_run_warm_up_dist',
  work: 'sid_run_training',
  recovery: 'sid_run_cool_down_dist',
  cooldown: 'sid_run_cool_down_dist',
} as const;
const SWIM_OVERVIEW = {
  warmup: 'sid_poolswim_warm_up_dist',
  work: 'sid_poolswim_dist_default',
  recovery: 'sid_poolswim_cool_down_dist',
  cooldown: 'sid_poolswim_cool_down_dist',
} as const;
/** 25 m pool, the editor's default; swim distances are whole lengths of it. */
const POOL_METERS = 25;
const TARGET_UNIT = { km: 1, m: 2 } as const;

function hubSport(workout: Workout): HubSport | null {
  if (workout.sport === 'swimming')
    return workout.sportSubgroup === 'open_water_swimming' ? null : 3;
  if (workout.sport === 'fitness_equipment')
    return workout.sportSubgroup === 'strength_training' || workout.exercises?.length ? 4 : null;
  if (workout.sport === 'running' && workout.sportSubgroup === 'trail_running')
    return endsOnTime(workout) ? 5 : null;
  return null;
}

const blankExercise = (sportType: HubSport): HubExercise => ({
  access: 0,
  createTimestamp: 0,
  defaultOrder: 0,
  equipment: [1],
  groupId: '0',
  hrType: 0,
  intensityCustom: 0,
  intensityDisplayUnit: 0,
  intensityMultiplier: 0,
  intensityPercent: 0,
  intensityPercentExtend: 0,
  intensityType: 0,
  intensityValue: 0,
  intensityValueExtend: 0,
  isDefaultAdd: 0,
  isGroup: false,
  isIntensityPercent: false,
  part: [0],
  restType: 3,
  restValue: 0,
  sets: 1,
  sourceId: '0',
  sourceUrl: '',
  sportType,
  subType: 0,
  targetDisplayUnit: 0,
  targetType: 1,
  targetValue: 0,
  userId: 0,
  videoUrl: '',
});

function swimMeters(meters: number) {
  const lengths = Math.max(1, Math.round(meters / POOL_METERS));
  return Math.min(10_000, lengths * POOL_METERS);
}

/** Target fields: distances are stored in centimeters, times in seconds. */
function target(
  step: Pick<Interval, 'durationSeconds' | 'distanceMeters'>,
  sport: HubSport,
): HubExercise {
  if (step.distanceMeters !== null) {
    const meters = sport === 3 ? swimMeters(step.distanceMeters) : step.distanceMeters;
    return {
      targetType: 5,
      targetValue: Math.round(meters * 100),
      targetDisplayUnit: sport === 3 ? TARGET_UNIT.m : TARGET_UNIT.km,
    };
  }
  if (step.durationSeconds !== null)
    return { targetType: 2, targetValue: Math.max(1, Math.round(step.durationSeconds)) };
  return { targetType: 1, targetValue: 0 };
}

function runIntensity(step: Interval, ftpWatts: number | null): HubExercise {
  const value = step.target;
  if (!value) return {};
  switch (value.kind) {
    case 'heartRateBpm':
      // hrType 2 is an absolute heart rate range.
      return {
        intensityType: 2,
        hrType: 2,
        intensityValue: value.min,
        intensityValueExtend: value.max,
      };
    case 'paceSecondsPerKilometer':
      // Milliseconds per kilometer, fastest first.
      return {
        intensityType: 3,
        intensityDisplayUnit: 1,
        intensityValue: Math.round(value.min * 1000),
        intensityValueExtend: Math.round(value.max * 1000),
      };
    case 'powerWatts':
      return { intensityType: 6, intensityValue: value.min, intensityValueExtend: value.max };
    case 'powerPercentFtp': {
      if (!ftpWatts) return {};
      const watts = Math.round((value.percent * ftpWatts) / 100);
      return { intensityType: 6, intensityValue: watts, intensityValueExtend: watts };
    }
    case 'powerRampPercentFtp':
      if (!ftpWatts) return {};
      return {
        intensityType: 6,
        intensityValue: Math.round((value.startPercent * ftpWatts) / 100),
        intensityValueExtend: Math.round((value.endPercent * ftpWatts) / 100),
      };
    default:
      return {};
  }
}

function intervalExercise(step: Interval, sport: HubSport, ftpWatts: number | null): HubExercise {
  const swim = sport === 3;
  return {
    ...blankExercise(sport),
    ...CATALOG[step.kind],
    overview: (swim ? SWIM_OVERVIEW : RUN_OVERVIEW)[step.kind],
    ...target(step, sport),
    // Swim steps carry a stroke instead of an intensity; 0 is "not set".
    ...(swim ? { intensityType: 5, intensityValue: 0 } : runIntensity(step, ftpWatts)),
  };
}

/** Numbers ids and sort order; a repeat becomes a group row followed by its steps. */
function intervalExercises(workout: Workout, sport: HubSport, ftpWatts: number | null) {
  // Without steps the whole workout is one step: swims on distance, trail runs on time.
  const distance = sport === 3 || workout.durationSeconds === null ? workout.distanceMeters : null;
  const steps: WorkoutStep[] = workout.steps.length
    ? workout.steps
    : [
        {
          kind: 'work',
          distanceMeters: distance,
          durationSeconds: distance === null ? workout.durationSeconds : null,
          target: null,
          notes: '',
        },
      ];
  const rows: HubExercise[] = [];
  const add = (row: HubExercise, groupId = '0') => {
    const id = String(rows.length + 1);
    rows.push({ ...row, id, sortNo: rows.length + 1, groupId });
    return id;
  };
  for (const step of steps) {
    if (step.kind !== 'repeat') {
      add(intervalExercise(step, sport, ftpWatts));
      continue;
    }
    const groupId = add({
      ...blankExercise(sport),
      exerciseType: 0,
      sportType: 0,
      isGroup: true,
      name: '',
      overview: '',
      restType: 0,
      sets: step.times,
      targetType: 0,
    });
    rows[rows.length - 1].originId = groupId;
    for (const inner of step.steps) add(intervalExercise(inner, sport, ftpWatts), groupId);
  }
  return rows;
}

function repetitions(text: string | undefined) {
  const counts = (text ?? '').match(/\d+/g)?.map(Number) ?? [];
  return counts.length ? Math.max(...counts) : null;
}

function strengthExercise(exercise: StrengthExercise, index: number): HubExercise {
  const reps = repetitions(exercise.repetitions);
  const rest = exercise.restSeconds ?? null;
  const weight = exercise.weightKg ?? null;
  return {
    ...blankExercise(4),
    id: String(index + 1),
    sortNo: index + 1,
    exerciseType: 2,
    // A name outside the COROS catalog shows as typed.
    name: exercise.name.slice(0, 100),
    overview: 'sid_strength_training',
    originId: STRENGTH_ORIGIN,
    sets: exercise.sets ?? 1,
    ...(reps ? { targetType: 3, targetValue: reps } : { targetType: 1, targetValue: 0 }),
    ...(rest ? { restType: 1, restValue: Math.round(rest) } : {}),
    intensityType: 1,
    ...(weight ? { intensityValue: Math.round(weight * 1000), intensityDisplayUnit: 6 } : {}),
  };
}

function strengthSummary(exercises: StrengthExercise[]) {
  return exercises
    .map((exercise) =>
      [
        exercise.name,
        exercise.sets && exercise.repetitions
          ? `${exercise.sets} x ${exercise.repetitions}`
          : exercise.repetitions,
        exercise.weightKg ? `${exercise.weightKg} kg` : exercise.loadDescription,
      ]
        .filter(Boolean)
        .join(' '),
    )
    .join('; ');
}

function overview(workout: Workout) {
  const notes = workout.notes
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  const list = workout.exercises?.length ? strengthSummary(workout.exercises) : '';
  return [list, notes].filter(Boolean).join(' | ').slice(0, 1000);
}

function strengthExercises(workout: Workout): HubExercise[] {
  if (workout.exercises?.length) return workout.exercises.map(strengthExercise);
  return [
    {
      ...blankExercise(4),
      id: '1',
      sortNo: 1,
      exerciseType: 2,
      name: 'T5067',
      overview: 'sid_strength_training',
      originId: STRENGTH_ORIGIN,
      intensityType: 1,
      ...target({ durationSeconds: workout.durationSeconds, distanceMeters: null }, 4),
    },
  ];
}

/** Translates a workout the MCP refuses to a Training Hub program, or says why it cannot. */
export function toHubProgram(workout: Workout, ftpWatts: number | null): HubResult {
  const sport = workout.kind === 'rest' ? null : hubSport(workout);
  if (!sport)
    return {
      unsupported:
        'COROS takes running, cycling, trail running, pool swimming and strength workouts',
    };
  const exercises =
    sport === 4 ? strengthExercises(workout) : intervalExercises(workout, sport, ftpWatts);
  const counted = exercises.filter((exercise) => !exercise.isGroup);
  const totalSets = counted.reduce((sum, exercise) => sum + Number(exercise.sets), 0);
  return {
    program: {
      access: 0,
      authorId: '0',
      createTimestamp: 0,
      distance: 0,
      duration: 0,
      essence: 0,
      estimatedType: 0,
      estimatedValue: 0,
      exerciseNum: counted.length,
      exercises,
      headPic: '',
      id: '0',
      idInPlan: '0',
      name: workout.title.slice(0, 100),
      nickname: '',
      originEssence: 0,
      overview: overview(workout),
      // The editor saves trail running programs with version 4 and the others with 2.
      pbVersion: sport === 5 ? 4 : 2,
      planIdIndex: 0,
      ...(sport === 3
        ? { poolLength: POOL_METERS * 100, poolLengthId: 1, poolLengthUnit: TARGET_UNIT.m }
        : { poolLength: 0 }),
      profile: '',
      referExercise: { hrType: 0, intensityType: 0, valueType: 0 },
      sex: 0,
      shareUrl: '',
      simple: false,
      sourceUrl: '',
      sportType: sport,
      star: 0,
      subType: 65535,
      targetType: 0,
      targetValue: 0,
      thirdPartyId: 0,
      totalSets: sport === 4 ? totalSets : counted.length,
      trainingLoad: 0,
      type: 0,
      unit: 0,
      userId: '0',
      version: 0,
      videoCoverUrl: '',
      videoUrl: '',
    },
  };
}

/** Same date and program give the same fingerprint, so unchanged workouts are never resent. */
export function programFingerprint(date: string, program: HubProgram) {
  return createHash('sha256').update(JSON.stringify({ date, program })).digest('hex');
}
