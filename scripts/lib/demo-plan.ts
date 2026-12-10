import type { WorkoutStep } from '../../packages/contracts/src';

export const DEMO_PROFILE_FTP_WATTS = 245;

export const PUBLIC_DEMO_LIVE_PLUGINS = ['cycling-zwo-export', 'trainer-control'] as const;

type IntervalStep = Exclude<WorkoutStep, { kind: 'repeat' }>;

export type DemoPlanWorkout = {
  title: string;
  sport: 'cycling' | 'running';
  day: number;
  durationSeconds: number;
  distanceMeters: null;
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
  notes: string,
  steps: WorkoutStep[],
): DemoPlanWorkout {
  return {
    title,
    sport: 'cycling',
    day,
    durationSeconds: stepTotalSeconds(steps),
    distanceMeters: null,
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
    distanceMeters: null,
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
