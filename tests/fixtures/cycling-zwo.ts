import { workoutSchema, type WorkoutStep } from '@athlete-panel/contracts';

export const fixedEffort = {
  kind: 'work',
  durationSeconds: 300,
  distanceMeters: null,
  target: { kind: 'powerWatts', min: 200, max: 200 },
  notes: 'Hold steady.',
} as const;

export const cyclingSteps: WorkoutStep[] = [
  {
    ...fixedEffort,
    kind: 'warmup',
    target: { kind: 'powerWatts', min: 180, max: 220 },
    notes: 'Find your cadence.',
  },
  {
    kind: 'repeat',
    times: 2,
    steps: [
      fixedEffort,
      {
        ...fixedEffort,
        kind: 'recovery',
        durationSeconds: 60,
        target: { kind: 'powerWatts', min: 120, max: 120 },
        notes: 'Easy spin.',
      },
    ],
  },
  { ...fixedEffort, kind: 'cooldown', durationSeconds: 120, notes: 'Relax.' },
];

export const syntheticRide = workoutSchema.parse({
  id: '00000000-0000-4000-8000-000000000119',
  revision: 1,
  title: 'Athlete Panel ZWO sample',
  sport: 'cycling',
  sportSubgroup: 'indoor_cycling',
  schedule: { kind: 'independent', date: '2030-01-09' },
  notes: 'Synthetic Zwift compatibility check.',
  steps: cyclingSteps,
});

export const tempoTrioSteps: WorkoutStep[] = [
  { ...fixedEffort, kind: 'warmup', target: { kind: 'powerWatts', min: 130, max: 160 } },
  {
    kind: 'repeat',
    times: 3,
    steps: [
      { ...fixedEffort, durationSeconds: 240 },
      {
        ...fixedEffort,
        kind: 'recovery',
        durationSeconds: 120,
        target: { kind: 'powerWatts', min: 120, max: 120 },
        notes: 'Easy spin.',
      },
    ],
  },
  {
    ...fixedEffort,
    kind: 'cooldown',
    durationSeconds: 120,
    target: { kind: 'powerWatts', min: 110, max: 110 },
  },
];
