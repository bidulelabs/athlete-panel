import { randomUUID } from 'node:crypto';
import { formatDateInTimeZone } from '../../plugins/training/dates';
import type {
  CommandInput,
  ExerciseSetsEdit,
  NutritionProfile,
  StrengthExercise,
  StrengthLoadEdit,
  WorkoutStep,
} from '../../packages/contracts/src';

export const DEMO_PROFILE_TIME_ZONE = 'Europe/Paris';
export function demoProfileDate(instant = new Date()) {
  return formatDateInTimeZone(instant, DEMO_PROFILE_TIME_ZONE);
}

export const DEMO_PROFILE_FTP_WATTS = 245;
export const DEMO_PROFILE_RESTING_HR_BPM = 49;
export const DEMO_PROFILE_MAX_HR_BPM = 188;

export const DEMO_NUTRITION_PRODUCT_IDS = {
  gel: '10000000-0000-4000-8000-000000000001',
  drink: '10000000-0000-4000-8000-000000000002',
  bar: '10000000-0000-4000-8000-000000000003',
} as const;

const DEMO_STRENGTH_EXERCISE_IDS = {
  splitSquat: '10000000-0000-4000-8000-000000000101',
  rdl: '10000000-0000-4000-8000-000000000102',
  stepUp: '10000000-0000-4000-8000-000000000103',
  sidePlank: '10000000-0000-4000-8000-000000000104',
} as const;

type IntervalStep = Exclude<WorkoutStep, { kind: 'repeat' }>;

type DemoPlanWorkout = {
  title: string;
  sport: 'cycling' | 'running';
  day: number;
  durationSeconds: number;
  distanceMeters: number;
  order: 1;
  notes: string;
  steps: WorkoutStep[];
};

function ramp(
  kind: IntervalStep['kind'],
  durationSeconds: number,
  startPercent: number,
  endPercent: number,
  notes: string,
): IntervalStep {
  return {
    kind,
    durationSeconds,
    distanceMeters: null,
    target: { kind: 'powerRampPercentFtp', startPercent, endPercent },
    notes,
  };
}

function ftp(
  kind: IntervalStep['kind'],
  durationSeconds: number,
  percent: number,
  notes: string,
): IntervalStep {
  return {
    kind,
    durationSeconds,
    distanceMeters: null,
    target: { kind: 'powerPercentFtp', percent },
    notes,
  };
}

function watts(
  kind: IntervalStep['kind'],
  durationSeconds: number,
  min: number,
  max: number,
  notes: string,
): IntervalStep {
  return {
    kind,
    durationSeconds,
    distanceMeters: null,
    target: { kind: 'powerWatts', min, max },
    notes,
  };
}

export function stepTotalSeconds(steps: readonly WorkoutStep[]): number {
  let total = 0;
  for (const step of steps) {
    if (step.kind === 'repeat') total += step.times * stepTotalSeconds(step.steps);
    else total += step.durationSeconds ?? 0;
  }
  return total;
}

function cyclingWorkout(
  day: number,
  title: string,
  distanceMeters: number,
  notes: string,
  steps: WorkoutStep[],
): DemoPlanWorkout {
  return {
    title,
    sport: 'cycling',
    day,
    durationSeconds: stepTotalSeconds(steps),
    distanceMeters,
    order: 1,
    notes,
    steps,
  };
}

function easyMiles(week: number): DemoPlanWorkout {
  const workMinutes = [25, 30, 25][week]!;
  const workPercent = [68, 70, 68][week]!;
  const workCue = [
    'Conversational endurance spin; keep shoulders relaxed.',
    'Steady aerobic effort at 85–95 rpm.',
    'Keep legs ticking over without extra fatigue.',
  ][week]!;
  return cyclingWorkout(
    week * 7 + 1,
    'Easy miles',
    [22_000, 25_000, 22_000][week]!,
    'Aerobic endurance ride using percentage-of-FTP ramps and steady blocks.',
    [
      ramp('warmup', 600, 50, 65, 'Ease in with a light, relaxed cadence.'),
      ftp('work', workMinutes * 60, workPercent, workCue),
      ramp('cooldown', 600, 65, 45, 'Gradually back off and spin out the legs.'),
    ],
  );
}

function thresholdIntervals(week: number): DemoPlanWorkout {
  const specs = [
    {
      bookendMinutes: 12,
      times: 3,
      workMinutes: 8,
      workPercent: 95,
      recoveryMinutes: 4,
      workCue: 'Hold smooth, controlled threshold pressure.',
    },
    {
      bookendMinutes: 15,
      times: 3,
      workMinutes: 10,
      workPercent: 97,
      recoveryMinutes: 5,
      workCue: 'Stay seated and steady through the final two minutes.',
    },
    {
      bookendMinutes: 12,
      times: 4,
      workMinutes: 8,
      workPercent: 100,
      recoveryMinutes: 4,
      workCue: 'Controlled FTP pace; focus on smooth pedaling.',
    },
  ][week]!;
  return cyclingWorkout(
    week * 7 + 2,
    'Threshold intervals',
    [30_000, 36_000, 34_000][week]!,
    'Keep the efforts controlled. Finish feeling you could do one more.',
    [
      ramp('warmup', specs.bookendMinutes * 60, 55, 78, 'Build cadence smoothly toward tempo.'),
      {
        kind: 'repeat',
        times: specs.times,
        steps: [
          ftp('work', specs.workMinutes * 60, specs.workPercent, specs.workCue),
          ftp('recovery', specs.recoveryMinutes * 60, 55, 'Spin easy and reset breathing.'),
        ],
      },
      ramp('cooldown', specs.bookendMinutes * 60, 65, 45, 'Easy spin to bring heart rate down.'),
    ],
  );
}

function easyRun(week: number): DemoPlanWorkout {
  return {
    title: 'Easy run',
    sport: 'running',
    day: week * 7 + 4,
    durationSeconds: [2400, 2700, 2100][week]!,
    distanceMeters: [7_500, 7_500, 6_000][week]!,
    order: 1,
    notes: '',
    steps: [],
  };
}

function longEnduranceRide(week: number): DemoPlanWorkout {
  const specs = [
    {
      times: 2,
      bandMinutes: 35,
      bandMin: 155,
      bandMax: 180,
      surgeMinutes: 10,
      surgeWatts: 195,
      bandCue: 'Ride naturally inside the endurance power band.',
      surgeCue: 'Steady tempo lift to keep legs engaged.',
    },
    {
      times: 2,
      bandMinutes: 40,
      bandMin: 160,
      bandMax: 185,
      surgeMinutes: 15,
      surgeWatts: 200,
      bandCue: 'Stay smooth in the endurance band; fuel every 30 minutes.',
      surgeCue: 'Controlled tempo block with steady cadence.',
    },
    {
      times: 3,
      bandMinutes: 30,
      bandMin: 160,
      bandMax: 185,
      surgeMinutes: 10,
      surgeWatts: 205,
      bandCue: 'Steady aerobic range; ride ERG midpoint or switch to Slope.',
      surgeCue: 'Firm tempo surge without crossing threshold.',
    },
  ][week]!;
  return cyclingWorkout(
    week * 7 + 6,
    'Long endurance ride',
    [55_000, 62_000, 66_000][week]!,
    'Endurance watt ranges export as rider-controlled FreeRide cues in Zwift and default to ERG midpoint (or Slope) on the smart trainer.',
    [
      ramp('warmup', 900, 50, 65, 'Settle into an easy endurance rhythm.'),
      {
        kind: 'repeat',
        times: specs.times,
        steps: [
          watts('work', specs.bandMinutes * 60, specs.bandMin, specs.bandMax, specs.bandCue),
          watts(
            'work',
            specs.surgeMinutes * 60,
            specs.surgeWatts,
            specs.surgeWatts,
            specs.surgeCue,
          ),
        ],
      },
      ramp('cooldown', 900, 65, 45, 'Spin light to finish.'),
    ],
  );
}

function recoverySpin(week: number): DemoPlanWorkout {
  const workMinutes = [25, 30, 20][week]!;
  const workWatts = [130, 135, 130][week]!;
  const workCue = [
    'Flush the legs without building strain.',
    'Relaxed recovery cadence at 85–90 rpm.',
    'Short, light spin after the weekend.',
  ][week]!;
  return cyclingWorkout(
    week * 7 + 7,
    'Recovery spin',
    [18_000, 17_000, 15_000][week]!,
    'Low-watt recovery spin to promote blood flow between harder blocks.',
    [
      ramp('warmup', 600, 45, 55, 'Keep gearing light and cadence smooth.'),
      watts('work', workMinutes * 60, workWatts, workWatts, workCue),
      ramp('cooldown', 600, 55, 45, 'Easy spin down.'),
    ],
  );
}

export function buildDemoPlanWorkouts(): DemoPlanWorkout[] {
  return Array.from({ length: 3 }, (_, week) => [
    easyMiles(week),
    thresholdIntervals(week),
    easyRun(week),
    longEnduranceRide(week),
    recoverySpin(week),
  ]).flat();
}

export function buildDemoNutritionProfile(): NutritionProfile {
  return {
    products: [
      {
        id: DEMO_NUTRITION_PRODUCT_IDS.gel,
        name: 'Isotonic Citrus Gel',
        kind: 'gel',
        carbohydrateGrams: 30,
        fluidMillilitres: 0,
        sodiumMilligrams: 120,
        caffeineMilligrams: 0,
        source: 'label',
        tolerance: 'comfortable',
      },
      {
        id: DEMO_NUTRITION_PRODUCT_IDS.drink,
        name: 'Electrolyte Carb Mix (500 ml)',
        kind: 'drink',
        carbohydrateGrams: 35,
        fluidMillilitres: 500,
        sodiumMilligrams: 450,
        caffeineMilligrams: 0,
        source: 'label',
        tolerance: 'comfortable',
      },
      {
        id: DEMO_NUTRITION_PRODUCT_IDS.bar,
        name: 'Salted Oat & Date Bar',
        kind: 'food',
        carbohydrateGrams: 36,
        fluidMillilitres: 0,
        sodiumMilligrams: 210,
        caffeineMilligrams: 0,
        source: 'label',
        tolerance: 'comfortable',
      },
    ],
    carryCapacityMillilitres: 1000,
    preferences:
      'Prefer isotonic gels on sustained climbs and drink mix in the first flask; solid bar on flatter sections; avoid caffeine after noon.',
    usualPerHour: {
      carbohydrateGrams: 55,
      fluidMillilitres: 500,
      sodiumMilligrams: 400,
    },
    goalPerHour: {
      carbohydrateGrams: 70,
      fluidMillilitres: 550,
      sodiumMilligrams: 550,
    },
  };
}

export function buildDemoStrengthExercises(): StrengthExercise[] {
  return [
    {
      id: DEMO_STRENGTH_EXERCISE_IDS.splitSquat,
      name: 'Bulgarian split squat',
      sets: 3,
      repetitions: '8 each side',
      weightKg: 16,
      loadDescription: '2 × 8 kg dumbbells',
      restSeconds: 75,
      instructions: 'Controlled 3-second lowering phase; keep the front knee aligned over toes.',
    },
    {
      id: DEMO_STRENGTH_EXERCISE_IDS.rdl,
      name: 'Romanian deadlift',
      sets: 3,
      repetitions: '10',
      weightKg: 40,
      loadDescription: 'Barbell or 2 × 20 kg kettlebells',
      restSeconds: 90,
      instructions: 'Hinge cleanly at the hips with a neutral spine and braced trunk.',
    },
    {
      id: DEMO_STRENGTH_EXERCISE_IDS.stepUp,
      name: 'Weighted box step-up',
      sets: 3,
      repetitions: '10 each side',
      weightKg: 12,
      loadDescription: '2 × 6 kg dumbbells',
      restSeconds: 60,
      instructions: 'Drive through the whole foot onto a 40 cm box; control the step down.',
    },
    {
      id: DEMO_STRENGTH_EXERCISE_IDS.sidePlank,
      name: 'Side plank with hip abduction',
      sets: 3,
      repetitions: '30 s each side',
      weightKg: 0,
      loadDescription: 'Bodyweight',
      restSeconds: 45,
      instructions: 'Keep hips stacked and ribs quiet without letting the pelvis drop.',
    },
  ];
}

type WorkoutCreateCommand = Extract<CommandInput, { action: 'workout.create' }>;
type PeriodCreateCommand = Extract<CommandInput, { action: 'period.create' }>;
type NoteCreateCommand = Extract<CommandInput, { action: 'note.create' }>;

function buildDemoCurrentWeekStrengthWorkout(date: string): WorkoutCreateCommand['values'] {
  return {
    title: 'Trail strength & stability',
    sport: 'fitness_equipment',
    sportSubgroup: 'strength_training',
    schedule: { kind: 'independent', date },
    durationSeconds: 2700,
    distanceMeters: null,
    order: 1,
    notes: 'Single-leg stability and eccentric quad strength for steep alpine descents.',
    steps: [],
    exercises: buildDemoStrengthExercises(),
  };
}

type DemoPastWorkoutSpec = {
  values: WorkoutCreateCommand['values'];
  manualCompletion?: {
    performedDate: string;
    durationSeconds: number;
    distanceMeters: null;
    rpe: number;
    notes: string;
    exerciseSets: ExerciseSetsEdit[];
    loads: StrengthLoadEdit[];
  };
};

function buildPastStrengthCompletion(
  performedDate: string,
): NonNullable<DemoPastWorkoutSpec['manualCompletion']> {
  return {
    performedDate,
    durationSeconds: 2640,
    distanceMeters: null,
    rpe: 6,
    notes: 'Split squats felt controlled; hamstrings recovered well from Tuesday ride.',
    exerciseSets: [
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.splitSquat,
        exerciseName: 'Bulgarian split squat',
        sets: { reps: [8, 8, 8], perSide: true },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.rdl,
        exerciseName: 'Romanian deadlift',
        sets: { reps: [10, 10, 10] },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.stepUp,
        exerciseName: 'Weighted box step-up',
        sets: { reps: [10, 10, 10], perSide: true },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.sidePlank,
        exerciseName: 'Side plank with hip abduction',
        sets: { reps: [30, 30, 30], perSide: true },
      },
    ],
    loads: [
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.splitSquat,
        exerciseName: 'Bulgarian split squat',
        load: { weightKg: 16, equipment: '2 × 8 kg dumbbells' },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.rdl,
        exerciseName: 'Romanian deadlift',
        load: { weightKg: 40, equipment: 'Barbell' },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.stepUp,
        exerciseName: 'Weighted box step-up',
        load: { weightKg: 12, equipment: '2 × 6 kg dumbbells' },
      },
      {
        exerciseId: DEMO_STRENGTH_EXERCISE_IDS.sidePlank,
        exerciseName: 'Side plank with hip abduction',
        load: { weightKg: 0, equipment: 'Bodyweight' },
      },
    ],
  };
}

function buildDemoPastWorkouts(
  day: (offset: number) => string,
  previousThresholdId: string,
  rehearsalWorkoutId: string,
): DemoPastWorkoutSpec[] {
  const strengthDate = day(-5);
  return [
    {
      values: {
        id: previousThresholdId,
        title: 'Threshold intervals',
        sport: 'cycling',
        schedule: { kind: 'independent', date: day(-12) },
        durationSeconds: 3600,
        distanceMeters: null,
        order: 1,
        notes: '3 × 8 min at 95% FTP; keep cadence smooth.',
        steps: [
          ramp('warmup', 720, 55, 78, 'Progressive spin toward tempo.'),
          {
            kind: 'repeat',
            times: 3,
            steps: [
              ftp('work', 480, 95, 'Controlled threshold pressure.'),
              ftp('recovery', 240, 55, 'Easy spin between blocks.'),
            ],
          },
          ramp('cooldown', 720, 65, 45, 'Spin out easy.'),
        ],
      },
    },
    {
      values: {
        title: 'Trail climb progression',
        sport: 'running',
        sportSubgroup: 'trail_running',
        schedule: { kind: 'independent', date: day(-9) },
        durationSeconds: 4500,
        distanceMeters: 13500,
        plannedElevationGainMeters: 480,
        order: 1,
        notes: 'Power hike grades steeper than 14%; relax on the descent.',
        steps: [],
      },
    },
    {
      values: {
        title: 'Steady road ride',
        sport: 'cycling',
        schedule: { kind: 'independent', date: day(-6) },
        durationSeconds: 3900,
        distanceMeters: null,
        order: 1,
        notes: 'Steady Z2 aerobic endurance ride on rolling terrain.',
        steps: [],
      },
    },
    {
      values: {
        title: 'Trail strength & stability',
        sport: 'fitness_equipment',
        sportSubgroup: 'strength_training',
        schedule: { kind: 'independent', date: strengthDate },
        durationSeconds: 2700,
        distanceMeters: null,
        order: 1,
        notes: 'Baseline strength maintenance during Ridge Build.',
        steps: [],
        exercises: buildDemoStrengthExercises(),
      },
      manualCompletion: buildPastStrengthCompletion(strengthDate),
    },
    {
      values: {
        id: rehearsalWorkoutId,
        title: 'Long ridge rehearsal run',
        sport: 'running',
        sportSubgroup: 'trail_running',
        schedule: { kind: 'independent', date: day(-2) },
        durationSeconds: 7800,
        distanceMeters: 21500,
        plannedElevationGainMeters: 860,
        order: 1,
        notes:
          'Dress rehearsal for Ridge Trail 28 km: test 70 g/h carbs and pole stowing on climbs.',
        steps: [],
      },
    },
  ];
}

// Keep a shortened session in the history even on Monday and Tuesday.
export function partialThresholdDate(today: string, day: (offset: number) => string) {
  return day(1) < today ? day(1) : day(-12);
}

export function buildDemoWorkoutCommands({
  day,
  today,
  publicDemo,
  planId,
  proposalTargetWorkoutId,
  rehearsalWorkoutId,
}: {
  day: (offset: number) => string;
  today: string;
  publicDemo: boolean;
  planId: string;
  proposalTargetWorkoutId: string;
  rehearsalWorkoutId: string;
}): CommandInput[] {
  const thresholdId = randomUUID();
  const commands: CommandInput[] = buildDemoPlanWorkouts().map(({ day: planDay, ...workout }) => ({
    action: 'workout.create',
    values: {
      ...(planDay === 9 ? { id: proposalTargetWorkoutId } : {}),
      ...(publicDemo && planDay === 2 ? { id: thresholdId } : {}),
      ...workout,
      distanceMeters: publicDemo ? workout.distanceMeters : null,
      schedule: { kind: 'plan', planId, day: planDay },
    },
  }));
  if (!publicDemo) return commands;

  commands.push({ action: 'workout.create', values: buildDemoCurrentWeekStrengthWorkout(day(2)) });
  const previousThresholdId = randomUUID();
  for (const spec of buildDemoPastWorkouts(day, previousThresholdId, rehearsalWorkoutId)) {
    const id = spec.values.id ?? randomUUID();
    commands.push({ action: 'workout.create', values: { ...spec.values, id } });
    if (spec.manualCompletion) {
      const { exerciseSets, loads, ...values } = spec.manualCompletion;
      commands.push(
        {
          action: 'workout.complete',
          id,
          expectedRevision: 1,
          values: { status: 'completed', ...values },
          exerciseSets,
        },
        { action: 'workout.logStrengthLoads', id, expectedRevision: 1, loads },
      );
    }
  }
  // Record the athlete's reason first. Automatic matching adds the watch measurements.
  const performedDate = partialThresholdDate(today, day);
  commands.push({
    action: 'workout.complete',
    id: performedDate === day(1) ? thresholdId : previousThresholdId,
    expectedRevision: 1,
    values: {
      status: 'partial',
      performedDate,
      rpe: 7,
      reason: 'I had time for two of the three intervals before work.',
    },
  });
  return commands;
}

export function buildDemoPhases(day: (offset: number) => string): PeriodCreateCommand['values'][] {
  return [
    {
      name: 'Aerobic Base',
      role: 'base',
      startDate: day(-35),
      endDate: day(-15),
      focus: 'Aerobic foundation and trail durability',
      weeklyDurationSeconds: {
        firstWeek: { min: 6 * 3600, max: 8 * 3600 },
        lastWeek: { min: 7 * 3600, max: 9 * 3600 },
      },
      weeklyDistanceMeters: null,
      weeklyElevationGainMeters: {
        firstWeek: { min: 600, max: 900 },
        lastWeek: { min: 800, max: 1100 },
      },
    },
    {
      name: 'Ridge Build',
      role: 'build',
      startDate: day(-14),
      endDate: day(13),
      focus: 'Threshold cycling and sustained trail climbing',
      weeklyDurationSeconds: {
        firstWeek: { min: 7.5 * 3600, max: 9.5 * 3600 },
        lastWeek: { min: 8.5 * 3600, max: 10.5 * 3600 },
      },
      weeklyDistanceMeters: {
        firstWeek: { min: 55000, max: 70000 },
        lastWeek: { min: 65000, max: 80000 },
      },
      weeklyElevationGainMeters: {
        firstWeek: { min: 900, max: 1200 },
        lastWeek: { min: 1100, max: 1450 },
      },
    },
    {
      name: 'Race Taper',
      role: 'taper',
      startDate: day(14),
      endDate: day(19),
      focus: 'Freshen legs for Ridge Trail 28 km',
      weeklyDurationSeconds: {
        firstWeek: { min: 4 * 3600, max: 5.5 * 3600 },
        lastWeek: { min: 3.5 * 3600, max: 4.5 * 3600 },
      },
      weeklyDistanceMeters: null,
      weeklyElevationGainMeters: {
        firstWeek: { min: 250, max: 450 },
        lastWeek: { min: 200, max: 350 },
      },
    },
    {
      name: 'Post-Race Recovery',
      role: 'recovery',
      startDate: day(21),
      endDate: day(27),
      focus: 'Easy movement and recovery after Ridge Trail 28 km',
      weeklyDurationSeconds: {
        firstWeek: { min: 2.5 * 3600, max: 4 * 3600 },
        lastWeek: { min: 3 * 3600, max: 4.5 * 3600 },
      },
      weeklyDistanceMeters: null,
      weeklyElevationGainMeters: null,
    },
  ];
}

export function buildDemoNotes(day: (offset: number) => string): NoteCreateCommand['values'][] {
  return [
    {
      title: 'Keep it sustainable',
      body: 'Consistency first. Protect the easy days so Saturday climbs feel controlled.',
      schedule: { kind: 'independent', date: day(2) },
    },
    {
      title: 'Race kit check before taper',
      body: 'Verify flasks, headlamp battery, and poles before the final taper week for Ridge Trail 28 km.',
      schedule: { kind: 'independent', date: day(14) },
    },
  ];
}
