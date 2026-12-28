import {
  objectiveReportSchema,
  reportCommandSchema,
  type ObjectiveReport,
} from './training-outcome';
import {
  conditionCommandSchema,
  conditionGrantSchema,
  conditionRecordSchema,
  describeConditions,
  type ConditionRecord,
} from './effort-conditions';
import {
  phaseObjectiveSchema,
  objectiveCommandSchema,
  type PhaseObjective,
} from './phase-objective';
import {
  benchmarkSchema,
  benchmarkCommandSchema,
  benchmarkGrantSchema,
  describeBenchmarks,
  type Benchmark,
} from './benchmark';
import {
  movementFields,
  measureSchema,
  loadKindSchema,
  performedSetDetailSchema,
} from './strength';
import { intervalEvidenceSchema } from './race-intervals';
import {
  raceLinkSchema,
  raceLinkCommandSchema,
  matchingGrantSchema,
  type RaceLink,
} from './race-matching';
import { z } from 'zod';
import {
  raceReviewOutcomes,
  resultFields,
  raceResultCommandSchema,
  storedRaceResultCommandSchema,
  publishedSourceSchema,
  resultDesignationSchema,
  resultEvidenceSchema,
  legacyResultsUrl,
} from './race-results';
import { pastRaceSourceSchema, pastRaceCommandSchema } from './past-races';
import { reportedFields, raceFeedbackFields, raceFeedbackCommandSchema } from './reported-feedback';
import { raceEditionSchema, raceHistoryGrantSchema } from './race-history';
import { raceTypeSchema, type RaceType } from './race-type';
export { raceTypes, raceTypeLabels, raceTypeSchema, type RaceType } from './race-type';
import {
  equipmentPreferencesSchema,
  exerciseEquipmentListSchema,
  equipmentLoadMatches,
} from './equipment';
import { validSportSelection, isRest } from './sports';

export const sportSchema = z.string().min(1).max(100);
export type Sport = z.infer<typeof sportSchema>;
export const importProviderSchema = z.enum(['garmin', 'apple-health', 'coros', 'igpsport']);
export type ImportProvider = z.infer<typeof importProviderSchema>;
export const activityProviderSchema = z.enum([...importProviderSchema.options, 'trainer']);
export type ActivityProvider = z.infer<typeof activityProviderSchema>;
const activityProviderLabels: Record<ActivityProvider, string> = {
  garmin: 'Garmin',
  'apple-health': 'Apple Health',
  coros: 'COROS',
  igpsport: 'iGPSPORT',
  trainer: 'Trainer',
};
export function activityProviderLabel(provider: ActivityProvider): string {
  return activityProviderLabels[provider];
}
export const idSchema = z.uuid();
export const revisionSchema = z.number().int().positive();
export const nonnegativeSchema = z.number().finite().nonnegative();
export const dateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((value) => {
    const parsed = new Date(`${value}T12:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
  }, 'Use a real calendar date in YYYY-MM-DD format.');
export const timestampSchema = z.iso.datetime({ offset: true });
export const timezoneSchema = z
  .string()
  .max(100)
  .refine((value) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: value });
      return true;
    } catch {
      return false;
    }
  }, 'Use an IANA timezone.');
const text = z.string().trim().min(1).max(255);
const notes = z.string().max(4000);
export const narrativeSchema = z.string().max(20000);
const nullableNumber = nonnegativeSchema.nullable();
const privateNotes = <T extends z.ZodString>(schema: T) =>
  schema.describe('Private text. Agents read and write it only when their grant includes notes.');
const base = { id: idSchema, revision: revisionSchema };

export const scheduleSchema = z
  .discriminatedUnion('kind', [
    z.object({ kind: z.literal('independent'), date: dateSchema }).strict(),
    z
      .object({
        kind: z.literal('plan'),
        planId: idSchema.describe('Id of the plan that places this record.'),
        day: z
          .number()
          .int()
          .min(1)
          .max(3660)
          .describe('Day within the plan, 1-based: day 1 is the plan startDate.'),
      })
      .strict(),
  ])
  .describe('Either an independent date or a day within a plan, never both.');
export type Schedule = z.infer<typeof scheduleSchema>;

export const heartRateZoneBoundsSchema = z
  .array(z.number().int().min(1).max(300).describe('Upper bound of a zone, in beats per minute.'))
  .max(6)
  .refine(
    (values) =>
      values.every((value, index) => {
        const previous = values[index - 1];
        return index === 0 || (previous !== undefined && value > previous);
      }),
    'Heart-rate zone upper bounds must be strictly ascending.',
  );
const availableSeconds = z.number().int().min(0).max(86400);
export const weekStartsOnPreferenceSchema = z.enum(['auto', 'sunday', 'monday']);
export type WeekStartsOnPreference = z.infer<typeof weekStartsOnPreferenceSchema>;
const units = z.enum(['metric', 'imperial']);
const weeklyAvailability = z
  .object({
    monday: availableSeconds,
    tuesday: availableSeconds,
    wednesday: availableSeconds,
    thursday: availableSeconds,
    friday: availableSeconds,
    saturday: availableSeconds,
    sunday: availableSeconds,
  })
  .strict();
const heartRateZones = z
  .object({ cycling: heartRateZoneBoundsSchema, running: heartRateZoneBoundsSchema })
  .strict();
export const thresholdSourceLabels = {
  tested: 'Tested',
  device_estimate: 'Device estimate',
  entered: 'Entered',
} as const;
const thresholdSource = z
  .object({
    source: z
      .enum(['tested', 'device_estimate', 'entered'])
      .describe(
        'Where the value comes from: tested (a test or a race effort), device_estimate (a watch or app estimate) or entered (typed by the owner without a test).',
      ),
    date: dateSchema.nullable().describe('Day the value was set or tested, or null when unknown.'),
  })
  .strict();
export type ThresholdSource = z.infer<typeof thresholdSource>;
export const thresholdSourcesSchema = z
  .object({
    maxHeartRate: thresholdSource.optional(),
    restingHeartRate: thresholdSource.optional(),
    heartRateZones: thresholdSource.optional(),
  })
  .strict();
export const thresholdSourceText = ({ source, date }: ThresholdSource, thisYear: number) => {
  if (!date) return thresholdSourceLabels[source];
  const day = new Date(`${date}T12:00:00Z`).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    ...(Number(date.slice(0, 4)) === thisYear ? {} : { year: 'numeric' as const }),
    timeZone: 'UTC',
  });
  return `${thresholdSourceLabels[source]} on ${day}`;
};
export const powerZoneBoundsSchema = z
  .array(z.number().int().min(1).max(500))
  .length(6)
  .refine(
    (values) => values.every((v, i) => v > (values[i - 1] ?? 0)),
    'Enter six increasing upper bounds in % FTP.',
  );
const ftpWatts = z.number().int().min(1).max(3000).nullable();
const restingHeartRateBpm = z.number().int().min(25).max(120).nullable();
const maxHeartRateBpm = z.number().int().min(100).max(240).nullable();
export const nutritionAmountMaximums = {
  carbohydrateGrams: 500,
  fluidMillilitres: 5000,
  sodiumMilligrams: 10000,
  caffeineMilligrams: 1000,
} as const;
const amountPerServing = (max: number) => z.number().finite().min(0).max(max).nullable();
const describedAmount = (max: number, description: string) =>
  amountPerServing(max).describe(description);
const toleranceLevels = ['comfortable', 'mild', 'poor'] as const;
export const nutritionProductSchema = z
  .object({
    id: idSchema,
    name: text,
    kind: z.enum(['gel', 'drink', 'food', 'other']),
    carbohydrateGrams: describedAmount(
      nutritionAmountMaximums.carbohydrateGrams,
      'Carbohydrate in one serving, in grams. null when unknown.',
    ),
    fluidMillilitres: describedAmount(
      nutritionAmountMaximums.fluidMillilitres,
      'Fluid in one serving, in millilitres. null when unknown.',
    ),
    sodiumMilligrams: describedAmount(
      nutritionAmountMaximums.sodiumMilligrams,
      'Sodium in one serving, in milligrams. null when unknown.',
    ),
    caffeineMilligrams: describedAmount(
      nutritionAmountMaximums.caffeineMilligrams,
      'Caffeine in one serving, in milligrams. null when unknown.',
    ),
    source: z.enum(['label', 'estimate']),
    tolerance: z.enum([...toleranceLevels, 'untested']),
  })
  .strict();
export type NutritionProduct = z.infer<typeof nutritionProductSchema>;
export const nutritionPerHourSchema = z
  .object({
    carbohydrateGrams: describedAmount(
      nutritionAmountMaximums.carbohydrateGrams,
      'Carbohydrate per hour, in grams. null when unknown.',
    ),
    fluidMillilitres: describedAmount(
      nutritionAmountMaximums.fluidMillilitres,
      'Fluid per hour, in millilitres. null when unknown.',
    ),
    sodiumMilligrams: describedAmount(
      nutritionAmountMaximums.sodiumMilligrams,
      'Sodium per hour, in milligrams. null when unknown.',
    ),
  })
  .strict();
export type NutritionPerHour = z.infer<typeof nutritionPerHourSchema>;
export const nutritionProfileSchema = z
  .object({
    products: z
      .array(nutritionProductSchema)
      .max(50)
      .refine(
        (products) => new Set(products.map((product) => product.id)).size === products.length,
        'Each product needs its own id.',
      ),
    carryCapacityMillilitres: z
      .number()
      .int()
      .min(0)
      .max(20000)
      .nullable()
      .describe('Fluid the athlete can carry, in millilitres. null when unknown.'),
    preferences: z.string().max(2000),
    usualPerHour: nutritionPerHourSchema.optional(),
    goalPerHour: nutritionPerHourSchema.optional(),
  })
  .strict();
export type NutritionProfile = z.infer<typeof nutritionProfileSchema>;
const decisionText = z.string().trim().min(1).max(400);
export const coachingDecisionSchema = z
  .object({
    objective: decisionText,
    decision: decisionText,
    rationale: decisionText,
    reassess: decisionText.optional(),
    nextProgression: decisionText.optional(),
  })
  .strict()
  .describe(
    'Brief athlete-facing training decisions only. Exclude private notes, medical details, chat transcripts and internal reasoning.',
  );
export const coachingDecisionLabels = {
  objective: 'Objective',
  decision: 'Decision',
  rationale: 'Why',
  reassess: 'Reassess',
  nextProgression: 'Next progression',
};
export type CoachingDecision = z.infer<typeof coachingDecisionSchema>;
export const coachingHistoryItemSchema = z
  .object({ proposalId: idSchema, appliedAt: z.iso.datetime(), decision: coachingDecisionSchema })
  .strict();
export const coachingHistoryRowSchema = coachingHistoryItemSchema.extend({
  hidden: z.boolean(),
  undone: z.boolean(),
});
export type CoachingHistoryRow = z.infer<typeof coachingHistoryRowSchema>;
export const decisionVisibilitySchema = z
  .object({ proposalId: idSchema, hidden: z.boolean() })
  .strict();
export const coachingPreferencesSchema = z
  .object({
    ambition: z.enum(['ask', 'cautious', 'balanced', 'ambitious']),
    variety: z.enum(['stable', 'balanced', 'frequent']),
  })
  .strict();
export type CoachingPreferences = z.infer<typeof coachingPreferencesSchema>;
export const defaultCoachingPreferences: CoachingPreferences = {
  ambition: 'ask',
  variety: 'balanced',
};
export const profileValuesSchema = z
  .object({
    displayName: text.default('Athlete'),
    units: units.default('metric'),
    timezone: timezoneSchema.default('Europe/Paris'),
    language: z.literal('en').default('en'),
    // Omission means Automatic without rewriting older stored/audited profiles.
    weekStartsOnPreference: weekStartsOnPreferenceSchema.optional(),
    goals: notes.default(''),
    weeklyAvailability: weeklyAvailability.default({
      monday: 0,
      tuesday: 0,
      wednesday: 0,
      thursday: 0,
      friday: 0,
      saturday: 0,
      sunday: 0,
    }),
    heartRateZones: heartRateZones.default({ cycling: [], running: [] }),
    ftpWatts: ftpWatts.default(null),
    powerZonePercentFtp: powerZoneBoundsSchema.optional(),
    restingHeartRateBpm: restingHeartRateBpm.optional(),
    maxHeartRateBpm: maxHeartRateBpm.optional(),
    thresholdSources: thresholdSourcesSchema.optional(),
    coachingPreferences: coachingPreferencesSchema.optional(),
    equipmentPreferences: equipmentPreferencesSchema.optional(),
    nutrition: nutritionProfileSchema.optional(),
  })
  .strict();
export const profileSchema = profileValuesSchema.extend({
  id: z.literal('owner'),
  revision: revisionSchema,
});
export type Profile = z.infer<typeof profileSchema>;

const boundedTargetSchema = z
  .object({
    kind: z
      .enum(['heartRateBpm', 'powerWatts', 'paceSecondsPerKilometer', 'rpe'])
      .describe(
        'Unit of min and max: beats per minute, watts, seconds per kilometer, or RPE from 1 to 10.',
      ),
    min: z.number().finite().positive().describe('Lower bound, in the unit of kind.'),
    max: z.number().finite().positive().describe('Upper bound, in the unit of kind.'),
  })
  .strict()
  .superRefine((target, ctx) => {
    if (target.min > target.max)
      ctx.addIssue({ code: 'custom', path: ['max'], message: 'Maximum must be at least minimum.' });
    if (target.kind === 'rpe' && (target.min < 1 || target.max > 10))
      ctx.addIssue({ code: 'custom', path: ['max'], message: 'RPE must be between 1 and 10.' });
    if (target.kind === 'heartRateBpm' && target.max > 300)
      ctx.addIssue({
        code: 'custom',
        path: ['max'],
        message: 'Heart rate must not exceed 300 bpm.',
      });
  });
const ftpPercent = z.number().finite().positive().describe('Percentage of FTP, e.g. 85 for 85%.');
export const targetSchema = z.discriminatedUnion('kind', [
  boundedTargetSchema,
  z.object({ kind: z.literal('powerPercentFtp'), percent: ftpPercent }).strict(),
  z
    .object({
      kind: z.literal('powerRampPercentFtp'),
      startPercent: ftpPercent,
      endPercent: ftpPercent,
    })
    .strict(),
]);
export const intervalStepSchema = z
  .object({
    kind: z.enum(['warmup', 'work', 'recovery', 'cooldown']),
    durationSeconds: nullableNumber
      .describe(
        'Step duration in seconds. Set exactly one of durationSeconds, distanceMeters and endsOnLapButton.',
      )
      .default(null),
    distanceMeters: nullableNumber
      .describe(
        'Step distance in meters. Set exactly one of durationSeconds, distanceMeters and endsOnLapButton.',
      )
      .default(null),
    endsOnLapButton: z
      .boolean()
      .describe(
        'True when the step has no set length and ends when the athlete presses the lap button. Set exactly one of durationSeconds, distanceMeters and endsOnLapButton.',
      )
      .optional(),
    target: targetSchema.nullable().default(null),
    notes: privateNotes(notes).default(''),
  })
  .strict()
  .superRefine((step, ctx) => {
    const endConditionCount = [
      step.durationSeconds !== null,
      step.distanceMeters !== null,
      step.endsOnLapButton,
    ].filter(Boolean).length;
    if (
      endConditionCount !== 1 ||
      (step.durationSeconds !== null && step.durationSeconds <= 0) ||
      (step.distanceMeters !== null && step.distanceMeters <= 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Each interval needs exactly one positive duration, distance or lap button end.',
      });
    }
  });
export const workoutStepSchema = z.discriminatedUnion('kind', [
  intervalStepSchema,
  z
    .object({
      kind: z.literal('repeat'),
      times: z.number().int().min(2).max(100).describe('Number of times the steps run.'),
      steps: z.array(intervalStepSchema).min(1).max(50),
    })
    .strict(),
]);
export type WorkoutStep = z.infer<typeof workoutStepSchema>;

// Older prescriptions have no row ID. Their one-based slot stays usable until an
// editor moves the row, at which point it carries that same ID explicitly.
export const exerciseIdSchema = z.union([idSchema, z.string().regex(/^slot-(?:[1-9]\d?|100)$/)]);
export function strengthExerciseId(exercise: { id?: string }, index: number): string {
  return exercise.id ?? `slot-${index + 1}`;
}
export const strengthLoadSchema = z
  .object({
    weightKg: nonnegativeSchema.describe(
      'Total external weight used, in kg. Zero means no added weight.',
    ),
    equipment: z
      .string()
      .trim()
      .min(1)
      .max(255)
      .optional()
      .describe('Equipment used, for example 2 × 8 kg kettlebells.'),
  })
  .strict();
export type StrengthLoad = z.infer<typeof strengthLoadSchema>;
const strengthLoadsSchema = z.record(
  exerciseIdSchema,
  strengthLoadSchema.extend({ exerciseName: text }),
);
const strengthLoadEdit = z
  .object({
    exerciseId: exerciseIdSchema.describe(
      'Prescribed exercise id, or slot-N for an older row without an id (N is one-based).',
    ),
    exerciseName: text.describe('Exact prescribed exercise name at the reviewed revision.'),
    load: strengthLoadSchema
      .extend({
        equipment: strengthLoadSchema.shape.equipment
          .nullable()
          .describe('Omit to keep the logged equipment on a workout-log proposal. Null clears it.'),
      })
      .nullable()
      .describe('The reported load. Null explicitly clears this one entry.'),
  })
  .strict();
export type StrengthLoadEdit = z.infer<typeof strengthLoadEdit>;
export const recordedSetsSchema = z
  .object({
    reps: z
      .array(z.number().int().positive().max(10000).nullable())
      .min(1)
      .max(100)
      .describe('One entry per performed set, in order. Null means the rep count is unknown.'),
    perSide: z.boolean().optional().describe('True when the athlete counted reps per side.'),
    measure: measureSchema.optional(),
    details: z
      .array(performedSetDetailSchema)
      .min(1)
      .max(100)
      .optional()
      .describe(
        'One detail per performed set in reps order. For holds use null reps and record durationSeconds.',
      ),
  })
  .strict()
  .refine(({ details, reps, measure }) => {
    if (!details) return measure !== 'hold';
    return (
      details.length === reps.length &&
      new Set(details.map((d) => d.id)).size === details.length &&
      (measure === 'hold'
        ? reps.every((r) => r === null)
        : details.every((d) => d.durationSeconds === undefined))
    );
  }, 'Keep a distinct detail for each set. Holds use seconds and null reps.');
export type RecordedSets = z.infer<typeof recordedSetsSchema>;
const exerciseSetsEditSchema = z
  .object({
    exerciseId: exerciseIdSchema,
    exerciseName: text,
    sets: recordedSetsSchema
      .nullable()
      .describe('Null clears just the recorded sets for this exercise.'),
  })
  .strict();
export type ExerciseSetsEdit = z.infer<typeof exerciseSetsEditSchema>;
export const workoutFeedbackSchema = z
  .object({
    ...reportedFields,
    feeling: z.enum(['very easy', 'easy', 'as expected', 'hard', 'very hard']).optional(),
    discomfort: z.enum(['none', 'mild', 'limiting', 'stopped']).optional(),
    area: text.optional(),
    injuryId: idSchema.optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, 'Choose at least one feedback field.');
export type WorkoutFeedback = z.infer<typeof workoutFeedbackSchema>;
const completionFields = z
  .object({
    feedback: workoutFeedbackSchema.optional(),
    status: z.enum(['completed', 'partial', 'skipped']),
    performedDate: dateSchema,
    durationSeconds: nullableNumber.default(null),
    distanceMeters: nullableNumber.default(null),
    elevationGainMeters: nullableNumber.optional(),
    rpe: z.number().finite().min(1).max(10).nullable().default(null),
    reason: narrativeSchema.default(''),
    notes: narrativeSchema.optional(),
  })
  .strict();
function requirePartialReason(completion: z.infer<typeof completionFields>, ctx: z.RefinementCtx) {
  if (completion.status === 'partial' && !completion.reason.trim())
    ctx.addIssue({
      code: 'custom',
      path: ['reason'],
      message: 'Give a reason for partial completion.',
    });
}
export const completionValuesSchema = completionFields.superRefine(requirePartialReason);
export const completionInputSchema = z
  .object({
    feedback: workoutFeedbackSchema.nullable().optional(),
    status: z.enum(['completed', 'partial', 'skipped']),
    performedDate: dateSchema,
    durationSeconds: nullableNumber
      .optional()
      .describe('Actual duration in seconds for a manual session.'),
    distanceMeters: nullableNumber
      .optional()
      .describe('Actual distance in meters for a manual session.'),
    elevationGainMeters: nullableNumber
      .optional()
      .describe('Actual elevation gain in meters for a manual session.'),
    rpe: z
      .number()
      .finite()
      .min(1)
      .max(10)
      .nullable()
      .optional()
      .describe('Athlete-reported perceived effort from 1 to 10.'),
    reason: narrativeSchema.optional(),
    notes: narrativeSchema.optional(),
  })
  .strict();

const sharedCompletionSchema = completionFields
  .extend({
    strengthLoads: strengthLoadsSchema.optional(),
    strengthSets: z
      .record(
        exerciseIdSchema,
        recordedSetsSchema.safeExtend({ exerciseName: text, ...movementFields }),
      )
      .optional(),
    source: z.enum(['manual', ...activityProviderSchema.options]),
    activityId: idSchema.nullable(),
    /** Set by the training service, never accepted in owner completion input. */
    linkMethod: z.enum(['manual', 'automatic']).optional(),
  })
  .superRefine((completion, ctx) => {
    const imported = completion.source !== 'manual';
    if (completion.linkMethod && !imported)
      ctx.addIssue({
        code: 'custom',
        path: ['linkMethod'],
        message: 'Only imported activities have a linking method.',
      });
    if (imported !== (completion.activityId !== null))
      ctx.addIssue({
        code: 'custom',
        path: ['activityId'],
        message: 'An imported completion must reference an activity.',
      });
    if (
      completion.status === 'skipped' &&
      (imported ||
        completion.durationSeconds !== null ||
        completion.distanceMeters !== null ||
        completion.elevationGainMeters != null ||
        completion.rpe !== null ||
        Object.keys(completion.strengthLoads ?? {}).length > 0 ||
        Object.keys(completion.strengthSets ?? {}).length > 0)
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Skipped completion cannot contain recorded actuals.',
      });
  });
export const completionSchema = sharedCompletionSchema.superRefine(requirePartialReason);
export type Completion = z.infer<typeof completionSchema>;

const planFieldsWithoutDefaults = {
  title: text,
  description: privateNotes(narrativeSchema),
  startDate: dateSchema
    .nullable()
    .describe(
      'Date of plan day 1. Null leaves the plan unscheduled; agent proposals need a date inside the grant.',
    ),
};
export const planValuesSchema = z
  .object({
    ...planFieldsWithoutDefaults,
    description: planFieldsWithoutDefaults.description.default(''),
    startDate: planFieldsWithoutDefaults.startDate.default(null),
  })
  .strict();
export const planSchema = planValuesSchema.extend(base);
export type Plan = z.infer<typeof planSchema>;
export const strengthExerciseSchema = z
  .object({
    id: exerciseIdSchema
      .optional()
      .describe(
        'Stable row id within this prescription. Preserve it when editing an existing exercise.',
      ),
    name: text,
    ...movementFields,
    measure: measureSchema.optional(),
    perSide: z.boolean().optional(),
    loadKind: loadKindSchema.optional(),
    sets: z.number().int().positive().nullable().optional().describe('Number of sets.'),
    repetitions: z
      .string()
      .max(255)
      .optional()
      .describe('Repetitions per set as free text, for example 8-10.'),
    equipment: exerciseEquipmentListSchema.optional(),
    weightKg: nullableNumber.optional().describe('Total external load in kilograms.'),
    loadDescription: z
      .string()
      .max(1000)
      .optional()
      .describe('Load as free text when it is not a weight.'),
    restSeconds: nullableNumber.optional().describe('Rest between sets in seconds.'),
    instructions: privateNotes(notes).optional(),
  })
  .strict()
  .refine(
    (e) => equipmentLoadMatches(e.equipment, e.weightKg),
    'The total external load must match the equipment weights.',
  );
export type StrengthExercise = z.infer<typeof strengthExerciseSchema>;
const workoutFieldsWithoutDefaults = {
  trainingLocationId: z
    .union([idSchema, z.literal('bodyweight')])
    .nullable()
    .describe('Saved location ID, bodyweight for no equipment, or null if unspecified.'),
  title: text,
  kind: z
    .enum(['workout', 'rest'])
    .describe('workout, or rest for a rest day with no sport, volume, steps or exercises.'),
  sport: sportSchema
    .nullable()
    .describe('Garmin sport group typeKey, for example running. Null for a rest day.'),
  sportSubgroup: sportSchema
    .nullable()
    .describe('Garmin typeKey inside the sport group, for example trail_running.'),
  plannedElevationGainMeters: nullableNumber.describe('Planned elevation gain in meters.'),
  exercises: z.array(strengthExerciseSchema).max(100),
  schedule: scheduleSchema,
  durationSeconds: nullableNumber.describe('Planned duration in seconds.'),
  distanceMeters: nullableNumber.describe('Planned distance in meters.'),
  steps: z.array(workoutStepSchema).max(100).describe('Interval steps, in order.'),
  order: z
    .number()
    .int()
    .min(1)
    .max(10000)
    .describe('Position among the workouts of the same day, 1-based.'),
  notes: privateNotes(narrativeSchema),
};
const workoutFields = {
  trainingLocationId: workoutFieldsWithoutDefaults.trainingLocationId.optional(),
  title: workoutFieldsWithoutDefaults.title,
  kind: workoutFieldsWithoutDefaults.kind.optional(),
  sport: workoutFieldsWithoutDefaults.sport,
  sportSubgroup: workoutFieldsWithoutDefaults.sportSubgroup.optional(),
  schedule: workoutFieldsWithoutDefaults.schedule,
  durationSeconds: workoutFieldsWithoutDefaults.durationSeconds.default(null),
  distanceMeters: workoutFieldsWithoutDefaults.distanceMeters.default(null),
  plannedElevationGainMeters: workoutFieldsWithoutDefaults.plannedElevationGainMeters.optional(),
  steps: workoutFieldsWithoutDefaults.steps.default([]),
  exercises: workoutFieldsWithoutDefaults.exercises.optional(),
  order: workoutFieldsWithoutDefaults.order.default(1),
  notes: workoutFieldsWithoutDefaults.notes.default(''),
};
const unrefinedWorkoutValues = z.object(workoutFields).strict();
function validateWorkout(value: z.infer<typeof unrefinedWorkoutValues>, ctx: z.RefinementCtx) {
  const exerciseIds = (value.exercises ?? []).map(strengthExerciseId);
  if (new Set(exerciseIds).size !== exerciseIds.length)
    ctx.addIssue({
      code: 'custom',
      path: ['exercises'],
      message: 'Each exercise needs a distinct row ID.',
    });
  if (value.sport !== 'cycling') {
    const checkTarget = (step: z.infer<typeof intervalStepSchema>, path: (number | string)[]) => {
      if (step.target?.kind === 'powerPercentFtp' || step.target?.kind === 'powerRampPercentFtp')
        ctx.addIssue({
          code: 'custom',
          path: [...path, 'target'],
          message: 'Percentage FTP targets require a cycling workout.',
        });
    };
    value.steps.forEach((step, i) =>
      step.kind === 'repeat'
        ? step.steps.forEach((child, j) => checkTarget(child, ['steps', i, 'steps', j]))
        : checkTarget(step, ['steps', i]),
    );
  }
  if (isRest(value)) {
    if (
      value.trainingLocationId != null ||
      value.sport !== null ||
      value.sportSubgroup != null ||
      value.durationSeconds !== null ||
      value.distanceMeters !== null ||
      value.plannedElevationGainMeters != null ||
      value.steps.length ||
      value.exercises?.length
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'Rest days have no sport, exercise prescription or volume.',
      });
    }
  } else if (!validSportSelection(value)) {
    ctx.addIssue({
      code: 'custom',
      path: ['sport'],
      message: 'Choose a Garmin group and a subgroup belonging to it.',
    });
  }
}
export const workoutValuesSchema = unrefinedWorkoutValues.superRefine(validateWorkout);
export const workoutSchema = workoutValuesSchema
  .safeExtend({
    ...base,
    completion: completionSchema.nullable().default(null),
  })
  .superRefine((value, ctx) => {
    if (isRest(value) && value.completion !== null)
      ctx.addIssue({
        code: 'custom',
        path: ['completion'],
        message: 'Rest days cannot have completion.',
      });
  });
export type Workout = z.infer<typeof workoutSchema>;
// Proposal context may redact the required reason for a partial session.
// Actual records and all mutation inputs still validate that reason.
export const sharedWorkoutSchema = workoutSchema.safeExtend({
  completion: sharedCompletionSchema.nullable().default(null),
});
export const noteValuesSchema = z
  .object({ title: text, body: privateNotes(narrativeSchema), schedule: scheduleSchema })
  .strict();
export const noteSchema = noteValuesSchema.extend(base);
export type Note = z.infer<typeof noteSchema>;
export const racePriorities = ['A', 'B', 'C'] as const;
export type RacePriority = (typeof racePriorities)[number];
export const racePriorityLabels: Record<RacePriority, string> = {
  A: 'A · Main goal',
  B: 'B · Important race',
  C: 'C · Training race',
};
export const racePrioritySchema = z
  .enum(racePriorities)
  .describe(
    'How much the race matters: A main goal (full taper and rest), B important race (short taper, then recover), C training race (train through it).',
  );
const onlyRaceHasRaceType = (event: { kind: string; raceType?: RaceType }) =>
  event.raceType === undefined || event.kind === 'race';
const onlyRaceHasRaceTypeIssue = {
  path: ['raceType'],
  message: 'Only a race has a race type.',
};
const onlyRaceHasPriority = (event: { kind: string; priority?: RacePriority }) =>
  event.priority === undefined || event.kind === 'race';
const onlyRaceHasPriorityIssue = {
  path: ['priority'],
  message: 'Only a race has a priority.',
};
export const eventValuesSchema = z
  .object({
    title: text,
    date: dateSchema,
    kind: z.enum(['race', 'goal', 'other']).default('goal'),
    notes: notes.default(''),
    priority: racePrioritySchema.optional(),
    raceType: raceTypeSchema.optional(),
  })
  .strict()
  .refine(onlyRaceHasPriority, onlyRaceHasPriorityIssue)
  .refine(onlyRaceHasRaceType, onlyRaceHasRaceTypeIssue);
export const eventSchema = eventValuesSchema
  .safeExtend({
    ...base,
    raceEdition: raceEditionSchema.optional(),
    pastRace: pastRaceSourceSchema.optional(),
    resultDesignation: resultDesignationSchema.optional(),
  })
  .refine((e) => !e.raceEdition || e.kind === 'race', 'Only races have editions.')
  .refine(
    (e) => !e.resultDesignation || e.kind === 'race',
    'Only races have published result sources.',
  );
export type TrainingEvent = z.infer<typeof eventSchema>;
const racePlanLine = z.string().trim().min(1).max(300);
const racePlanTarget = z
  .string()
  .trim()
  .max(120)
  .describe('What the athlete wants from this race. Only the owner sets it.');
const racePlanStrategyFields = {
  briefing: notes.describe('Race briefing in plain text.'),
  pacing: z
    .array(
      z
        .object({
          fromMeters: nonnegativeSchema.describe('Section start, in meters from the start line.'),
          toMeters: nonnegativeSchema.describe('Section end, in meters from the start line.'),
          effort: z
            .string()
            .trim()
            .min(1)
            .max(120)
            .describe('Effort or run and walk guidance for this section.'),
          name: z
            .string()
            .trim()
            .min(1)
            .max(60)
            .describe('Short name for this section, such as "Long climb to the pass". Optional.')
            .optional(),
        })
        .strict(),
    )
    .max(200)
    .refine(
      (sections) =>
        sections.every(
          (section, index) =>
            section.toMeters > section.fromMeters &&
            (index === 0 || section.fromMeters >= sections[index - 1]!.toMeters),
        ),
      'Pacing sections run from start to finish without overlap.',
    )
    .describe('Pacing by course section, in course order.'),
};
const racePlanStoredLineFields = {
  assumptions: z
    .array(racePlanLine)
    .max(20)
    .describe('Written before this release. No longer shown.'),
  openQuestions: z
    .array(racePlanLine)
    .max(20)
    .describe('Written before this release. No longer shown.'),
};
const racePlanAgentFields = { ...racePlanStrategyFields, ...racePlanStoredLineFields };
const racePlanCourseId = idSchema
  .nullable()
  .describe('Id of the course the strategy was written for. Null when the race has no course.');
const raceClockTime = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Use a time in HH:MM format.')
  .describe('Wall-clock time in the profile timezone, HH:MM.');
const raceCutoff = z
  .object({
    dayOffset: z.number().int().min(0).max(6).describe('Days after the race date.'),
    time: raceClockTime,
  })
  .strict()
  .nullable();
export const raceNutritionMaximums = {
  carbohydrateGramsPerHour: 500,
  fluidMillilitresPerHour: 5000,
  sodiumMilligramsPerHour: 10000,
  servings: 100,
  everyMinutes: 1440,
  cueWhen: 80,
  cueText: 300,
  scheduleRows: 30,
  cues: 20,
} as const;
const hourlyTarget = (max: number, unit: string) =>
  z.number().finite().min(0).max(max).nullable().describe(`Target in ${unit}. Null when unknown.`);
const racePlanStationFields = {
  id: idSchema,
  name: z
    .string()
    .trim()
    .min(1, 'Name each aid station.')
    .max(80, 'Keep an aid station name to 80 characters.'),
  distanceMeters: nonnegativeSchema.describe('Distance from the start line, in meters.'),
  cutoff: raceCutoff,
  stopSeconds: z
    .number()
    .int()
    .min(0)
    .max(86400)
    .describe('Planned stop at this station, in seconds.'),
  water: z.boolean(),
  food: z.string().trim().max(200),
  dropBag: z
    .array(
      z
        .object({
          productId: idSchema,
          servings: z
            .number()
            .int()
            .min(1)
            .max(100)
            .describe('Whole servings of the product left in the drop bag.'),
        })
        .strict(),
    )
    .max(20)
    .refine(
      (items) => new Set(items.map((item) => item.productId)).size === items.length,
      'List each product once in a drop bag.',
    ),
  action: z.string().trim().max(300),
  source: z.string().trim().max(120),
  verified: z.boolean(),
};
const racePlanStationSchema = z.object(racePlanStationFields).strict();
const racePlanStationCommandSchema = racePlanStationSchema.partial({
  source: true,
  verified: true,
});
const racePlanStationAgentSchema = racePlanStationSchema
  .omit({ source: true, verified: true })
  .extend({
    id: idSchema
      .optional()
      .describe('Id of an existing aid station, as read. Leave out for a new one.'),
  });
const stationsInCourseOrder = <Station extends z.ZodType<{ id?: string; distanceMeters: number }>>(
  station: Station,
) =>
  z
    .array(station)
    .max(60)
    .refine(
      (stations) =>
        stations.every(
          (item, index) => index === 0 || item.distanceMeters > stations[index - 1]!.distanceMeters,
        ),
      'Aid stations run in course order, each farther than the one before.',
    )
    .refine((stations) => {
      const ids = stations.flatMap((item) => (item.id ? [item.id] : []));
      return new Set(ids).size === ids.length;
    }, 'Each aid station needs its own id.')
    .describe('Aid stations in course order.');
const withoutHalfCharacters = (value: string) => !/\p{Cs}/u.test(value);
export const raceGearMaximums = { items: 60, name: 80, where: 60 } as const;
const racePlanGearSchema = z
  .object({
    id: idSchema,
    name: z
      .string()
      .trim()
      .min(1, 'Name each gear item.')
      .max(raceGearMaximums.name, `Keep a gear item name to ${raceGearMaximums.name} characters.`)
      .refine(withoutHalfCharacters),
    where: z
      .string()
      .trim()
      .max(raceGearMaximums.where, `Keep where it goes to ${raceGearMaximums.where} characters.`)
      .refine(withoutHalfCharacters)
      .describe(
        'Where the item goes, such as "On me", "Bag" or "Drop bag". Empty when not decided.',
      ),
    mandatory: z.boolean().describe('Whether the race requires it.'),
    packed: z.boolean().describe('Whether the owner ticked it as packed. Only the owner sets it.'),
  })
  .strict();
const racePlanGearCommandSchema = racePlanGearSchema.partial({ packed: true });
const racePlanGearAgentSchema = racePlanGearSchema.omit({ packed: true }).extend({
  id: idSchema
    .optional()
    .describe('Id of an existing gear item, as read. Leave out for a new one.'),
});
const gearListWithOwnIds = <Item extends z.ZodType<{ id?: string }>>(item: Item) =>
  z
    .array(item)
    .max(raceGearMaximums.items)
    .refine((gear) => {
      const ids = gear.flatMap((entry) => (entry.id ? [entry.id] : []));
      return new Set(ids).size === ids.length;
    }, 'Each gear item needs its own id.')
    .describe('Gear checklist, in the order the owner reads it.');
const racePlanDayFields = {
  startTime: raceClockTime.nullable(),
  finishCutoff: raceCutoff,
  stations: stationsInCourseOrder(racePlanStationSchema),
  nutrition: z
    .object({
      targets: z
        .object({
          carbohydrateGramsPerHour: hourlyTarget(
            raceNutritionMaximums.carbohydrateGramsPerHour,
            'grams of carbohydrate per hour',
          ),
          fluidMillilitresPerHour: hourlyTarget(
            raceNutritionMaximums.fluidMillilitresPerHour,
            'millilitres of fluid per hour',
          ),
          sodiumMilligramsPerHour: hourlyTarget(
            raceNutritionMaximums.sodiumMilligramsPerHour,
            'milligrams of sodium per hour',
          ),
        })
        .strict(),
      schedule: z
        .array(
          z
            .object({
              productId: idSchema,
              servings: z
                .number()
                .finite()
                .positive()
                .max(raceNutritionMaximums.servings)
                .describe('Servings of the product at each intake.'),
              everyMinutes: z
                .number()
                .int()
                .min(1)
                .max(raceNutritionMaximums.everyMinutes)
                .describe('Minutes between two intakes of the product.'),
            })
            .strict(),
        )
        .max(raceNutritionMaximums.scheduleRows),
      cues: z
        .array(
          z
            .object({
              when: z.string().trim().min(1).max(raceNutritionMaximums.cueWhen),
              text: z.string().trim().min(1).max(raceNutritionMaximums.cueText),
            })
            .strict(),
        )
        .max(raceNutritionMaximums.cues),
      daysBefore: notes,
      breakfast: notes,
      recovery: notes,
    })
    .strict()
    .describe('What to eat and drink before, during and after the race.'),
  gear: gearListWithOwnIds(racePlanGearSchema),
};
const racePlanAssumptionFields = {
  effortPercent: z.number().min(-30).max(50).multipleOf(0.5),
  weatherPercent: z.number().min(-20).max(50).multipleOf(0.5),
  weatherNote: z.string().trim().max(300).refine(withoutHalfCharacters),
};
const racePlanAgentDayFields = {
  startTime: racePlanDayFields.startTime.optional(),
  finishCutoff: racePlanDayFields.finishCutoff.optional(),
  stations: stationsInCourseOrder(racePlanStationAgentSchema).optional(),
  nutrition: racePlanDayFields.nutrition.optional(),
  gear: gearListWithOwnIds(racePlanGearAgentSchema).optional(),
};
export const emptyRaceNutrition: z.infer<typeof racePlanDayFields.nutrition> = {
  targets: {
    carbohydrateGramsPerHour: null,
    fluidMillilitresPerHour: null,
    sodiumMilligramsPerHour: null,
  },
  schedule: [],
  cues: [],
  daysBefore: '',
  breakfast: '',
  recovery: '',
};
export const racePlanSchema = z
  .object({
    eventId: idSchema.describe('Id of the race this plan prepares.'),
    target: racePlanTarget,
    ...racePlanStrategyFields,
    assumptions: racePlanStoredLineFields.assumptions.default([]),
    openQuestions: racePlanStoredLineFields.openQuestions.default([]),
    startTime: racePlanDayFields.startTime.default(null),
    finishCutoff: racePlanDayFields.finishCutoff.default(null),
    stations: racePlanDayFields.stations.default([]),
    nutrition: racePlanDayFields.nutrition.default(() => structuredClone(emptyRaceNutrition)),
    gear: racePlanDayFields.gear.default([]),
    effortPercent: racePlanAssumptionFields.effortPercent.default(0),
    weatherPercent: racePlanAssumptionFields.weatherPercent.default(0),
    weatherNote: racePlanAssumptionFields.weatherNote.default(''),
    writtenFor: z.object({ courseId: racePlanCourseId, target: racePlanTarget }).strict(),
  })
  .strict()
  .extend(base);
export type RacePlan = z.infer<typeof racePlanSchema>;
const rehearsalFields = {
  items: z
    .array(
      z
        .object({
          productName: text,
          carbohydrateGrams: amountPerServing(500),
          fluidMillilitres: amountPerServing(5000),
          sodiumMilligrams: amountPerServing(10000).optional(),
          plannedServings: z.number().finite().min(0).max(144000).nullable(),
          takenServings: z.number().finite().min(0).max(100).multipleOf(0.5),
        })
        .strict(),
    )
    .max(50),
  extraFluidMillilitres: z.number().int().min(0).max(20000),
  stomach: z.enum(toleranceLevels).nullable(),
  conditions: z.string().trim().max(120),
  lesson: notes,
};
export const rehearsalSchema = z
  .object({
    eventId: idSchema.describe('Id of the race this rehearsal prepares.'),
    workoutId: idSchema.describe('Id of the completed session the rehearsal was run on.'),
    ...rehearsalFields,
  })
  .strict()
  .extend(base);
export type Rehearsal = z.infer<typeof rehearsalSchema>;
export const RACE_SCENARIO_LIMIT = 4;
const raceScenarioStationLimit = 60;
const raceScenarioDraftFields = {
  name: z.string().trim().min(1).max(80).refine(withoutHalfCharacters),
  ...racePlanAssumptionFields,
  weatherSource: z
    .object({
      name: z.string().trim().min(1).max(80).refine(withoutHalfCharacters),
      readAt: timestampSchema,
    })
    .strict()
    .optional(),
  stops: z
    .array(
      z
        .object({
          stationId: idSchema,
          stopSeconds: racePlanStationFields.stopSeconds,
        })
        .strict(),
    )
    .max(raceScenarioStationLimit)
    .refine((stops) => new Set(stops.map((stop) => stop.stationId)).size === stops.length, {
      message: 'Each aid station appears once.',
    }),
};
const raceScenarioFields = {
  ...raceScenarioDraftFields,
  basedOn: z
    .object({
      courseId: racePlanCourseId,
      stations: z
        .array(
          z
            .object({
              id: idSchema,
              distanceMeters: nonnegativeSchema,
              stopSeconds: racePlanStationFields.stopSeconds.optional(),
              cutoff: racePlanStationFields.cutoff.optional(),
            })
            .strict(),
        )
        .max(raceScenarioStationLimit),
      courseEstimate: z
        .object({
          seconds: z.number().finite().positive(),
          lowSeconds: z.number().finite().positive(),
          highSeconds: z.number().finite().positive(),
        })
        .strict()
        .nullable()
        .optional(),
      effortPercent: racePlanAssumptionFields.effortPercent.optional(),
      weatherPercent: racePlanAssumptionFields.weatherPercent.optional(),
    })
    .strict(),
};
export const raceScenarioSchema = z
  .object({
    eventId: idSchema.describe('Id of the race whose plan this scenario compares.'),
    ...raceScenarioFields,
  })
  .strict()
  .extend(base);
export type RaceScenario = z.infer<typeof raceScenarioSchema>;
export const RACE_REVIEW_STATION_LIMIT = 60;
export const RACE_REVIEW_FUELING_LIMIT = 50;
export const raceReviewLessonLimit = 20;
const raceReviewTimeRange = z
  .object({
    seconds: nonnegativeSchema,
    lowSeconds: nonnegativeSchema,
    highSeconds: nonnegativeSchema,
  })
  .strict();
const raceReviewPlannedSchema = z
  .object({
    frozenAt: timestampSchema,
    planRevision: revisionSchema,
    courseId: racePlanCourseId,
    startTime: raceClockTime.nullable(),
    finishCutoff: raceCutoff,
    effortPercent: racePlanAssumptionFields.effortPercent,
    weatherPercent: racePlanAssumptionFields.weatherPercent,
    estimate: z
      .object({
        seconds: z.number().finite().positive(),
        lowSeconds: z.number().finite().positive(),
        highSeconds: z.number().finite().positive(),
      })
      .strict()
      .nullable(),
    finish: raceReviewTimeRange.nullable(),
    stations: z
      .array(
        z
          .object({
            id: idSchema,
            name: racePlanStationFields.name,
            distanceMeters: racePlanStationFields.distanceMeters,
            cutoff: racePlanStationFields.cutoff,
            stopSeconds: racePlanStationFields.stopSeconds,
            beyondCourse: z.boolean(),
            arrival: raceReviewTimeRange.nullable(),
          })
          .strict(),
      )
      .max(RACE_REVIEW_STATION_LIMIT),
    fueling: z
      .array(
        z
          .object({
            id: idSchema,
            productName: text,
            carbohydrateGrams: amountPerServing(500),
            fluidMillilitres: amountPerServing(5000),
            sodiumMilligrams: amountPerServing(10000).optional(),
            plannedServings: z.number().finite().min(0).max(144000).nullable(),
          })
          .strict(),
      )
      .max(RACE_REVIEW_FUELING_LIMIT),
  })
  .strict()
  .nullable();

const raceReviewFields = {
  extraFluidMillilitres: z.int().min(0).max(20000).nullish(),
  stomach: z.enum(toleranceLevels).nullish(),
  extraFuel: z
    .object({
      productName: text,
      carbohydrateGrams: amountPerServing(500),
      fluidMillilitres: amountPerServing(5000),
      sodiumMilligrams: amountPerServing(10000),
      takenServings: z.number().min(0).max(100).multipleOf(0.5).nullable(),
    })
    .strict()
    .nullish(),
  ...z.object(resultFields).partial().shape,
  ...raceFeedbackFields,
  activity: z
    .object({
      id: idSchema,
      startedAt: timestampSchema,
      durationSeconds: nullableNumber,
      distanceMeters: nullableNumber,
      elevationGainMeters: nullableNumber,
      averageHeartRate: nullableNumber,
    })
    .strict()
    .nullable(),
  outcome: z.enum(raceReviewOutcomes).nullable(),
  outcomeStationId: idSchema.nullable(),
  startedAt: raceClockTime.nullable(),
  finishedAt: raceCutoff,
  stations: z
    .array(
      z
        .object({
          stationId: idSchema,
          arrivedAt: raceCutoff,
          stopSeconds: racePlanStationFields.stopSeconds.nullable(),
        })
        .strict(),
    )
    .max(RACE_REVIEW_STATION_LIMIT),
  fueling: z
    .array(
      z
        .object({
          fuelingId: idSchema,
          takenServings: z.number().finite().min(0).max(100).multipleOf(0.5).nullable(),
        })
        .strict(),
    )
    .max(RACE_REVIEW_FUELING_LIMIT),
  explanation: notes.refine(withoutHalfCharacters),
  lessons: z
    .array(
      z
        .object({
          id: idSchema,
          kind: z.enum(['repeat', 'change']),
          evidence: intervalEvidenceSchema.optional(),
          text: z.string().trim().min(1).max(500).refine(withoutHalfCharacters),
        })
        .strict(),
    )
    .max(raceReviewLessonLimit),
};
const reviewValuesSchema = z.object(raceReviewFields);
export const emptyRaceReviewFields: z.infer<typeof reviewValuesSchema> = {
  activity: null,
  outcome: null,
  outcomeStationId: null,
  startedAt: null,
  finishedAt: null,
  stations: [],
  fueling: [],
  explanation: '',
  lessons: [],
};
const raceReviewIdentityFields = {
  eventId: idSchema.describe('Id of the race this review looks back on.'),
  raceDate: dateSchema,
  planned: raceReviewPlannedSchema,
};
export const raceReviewSchema = z
  .object({
    ...raceReviewIdentityFields,
    timezone: timezoneSchema,
    ...raceReviewFields,
    resultsUrl: legacyResultsUrl.optional(),
    resultEvidence: z.array(resultEvidenceSchema).optional(),
  })
  .strict()
  .extend(base);
export type RaceReview = z.infer<typeof raceReviewSchema>;
export const raceLessonSchema = z
  .object({
    id: idSchema,
    eventId: idSchema,
    raceTitle: z.string(),
    raceDate: dateSchema,
    kind: z.enum(['repeat', 'change']),
    text: z.string(),
  })
  .strict();
export type RaceLesson = z.infer<typeof raceLessonSchema>;
const weeklyRange = z
  .object({
    min: nonnegativeSchema.describe('Lowest weekly value, in the unit named by the target field.'),
    max: nonnegativeSchema.describe('Highest weekly value, in the unit named by the target field.'),
  })
  .strict()
  .refine((range) => range.min <= range.max, {
    path: ['max'],
    message: 'Maximum must be at least minimum.',
  });
const weeklyTarget = z
  .object({
    firstWeek: weeklyRange,
    lastWeek: weeklyRange.describe(
      'Weeks between the first and the last are interpolated linearly.',
    ),
  })
  .strict();
const editedWeek = z
  .object({
    weeklyDurationSeconds: weeklyRange.optional(),
    weeklyDistanceMeters: weeklyRange.optional(),
    weeklyElevationGainMeters: weeklyRange.optional(),
  })
  .strict()
  .refine(
    (week) =>
      week.weeklyDurationSeconds || week.weeklyDistanceMeters || week.weeklyElevationGainMeters,
    { message: 'An edited week sets at least one target.' },
  );
const editedWeeks = z
  .record(dateSchema, editedWeek)
  .describe(
    'Weeks whose targets are set by hand, keyed by the Monday of the week, so a change of week start keeps them. A target left out stays calculated from the first and last weeks.',
  );
export const editedWeekStartsInside = (monday: string, startDate: string, endDate: string) =>
  startDate <= monday &&
  new Date(Date.parse(monday) - 86400000).toISOString().slice(0, 10) <= endDate;
export const periodRoles = ['base', 'build', 'peak', 'taper', 'recovery'] as const;
const periodFieldsWithoutDefaults = {
  name: text,
  role: z.enum(periodRoles),
  startDate: dateSchema.describe(
    'First day of the period. A week belongs to the period holding its first day.',
  ),
  endDate: dateSchema.describe('Last day of the period.'),
  focus: z
    .string()
    .trim()
    .max(120)
    .describe('What the phase trains, such as "VO2max" or "Taper for the spring marathon".'),
  weeklyDurationSeconds: weeklyTarget
    .nullable()
    .describe('Weekly training time in seconds, every sport included.'),
  weeklyDistanceMeters: weeklyTarget.nullable().describe('Weekly distance in meters.'),
  weeklyElevationGainMeters: weeklyTarget.nullable().describe('Weekly elevation gain in meters.'),
  editedWeeks,
};
export const periodValuesSchema = z
  .object({
    ...periodFieldsWithoutDefaults,
    focus: periodFieldsWithoutDefaults.focus.default(''),
    weeklyDurationSeconds: periodFieldsWithoutDefaults.weeklyDurationSeconds.default(null),
    weeklyDistanceMeters: periodFieldsWithoutDefaults.weeklyDistanceMeters.default(null),
    weeklyElevationGainMeters: periodFieldsWithoutDefaults.weeklyElevationGainMeters.default(null),
    editedWeeks: editedWeeks.default({}),
  })
  .strict();
export const periodSchema = periodValuesSchema
  .extend(base)
  .refine((value) => value.endDate >= value.startDate, {
    path: ['endDate'],
    message: 'End date cannot be before start date.',
  })
  .refine(
    (value) =>
      Object.keys(value.editedWeeks).every(
        (monday) => new Date(`${monday}T12:00:00Z`).getUTCDay() === 1,
      ),
    { path: ['editedWeeks'], message: 'Edited weeks are keyed by the Monday of the week.' },
  )
  .refine(
    (value) =>
      Object.keys(value.editedWeeks).every((monday) =>
        editedWeekStartsInside(monday, value.startDate, value.endDate),
      ),
    { path: ['editedWeeks'], message: 'Edited weeks must start inside their phase.' },
  );
export type Period = z.infer<typeof periodSchema>;
export type EditedWeek = z.infer<typeof editedWeek>;
export type WeeklyTarget = z.infer<typeof weeklyTarget>;
export const MAX_INJURY_PROGRESS = 200;
export const injuryProgressSchema = z
  .object({
    id: idSchema,
    date: dateSchema,
    status: z.enum(['active', 'improving', 'returning', 'stable', 'resolved']),
    tolerated: notes.optional(),
    limitations: notes.optional(),
    notes: notes.optional(),
  })
  .strict();
export type InjuryProgress = z.infer<typeof injuryProgressSchema>;
export const injuryValuesSchema = z
  .object({
    bodyPart: text,
    description: notes.default(''),
    startDate: dateSchema,
    endDate: dateSchema.nullable().default(null),
    severity: z.enum(['mild', 'moderate', 'severe']).default('mild'),
    notes: notes.default(''),
  })
  .strict();
// A scoped read can omit the last report. The injury dates still describe the full record.
export const sharedInjurySchema = injuryValuesSchema
  .extend({ ...base, progress: z.array(injuryProgressSchema).max(MAX_INJURY_PROGRESS).optional() })
  .refine(
    (i) =>
      !i.progress?.length ||
      (new Set(i.progress.map((p) => p.id)).size === i.progress.length &&
        i.progress.every(
          (p, index) =>
            p.date >= (i.progress?.[index - 1]?.date ?? i.startDate) &&
            (i.endDate === null || p.date <= i.endDate),
        )),
    'Check the injury dates and latest progress update.',
  )
  .refine((value) => value.endDate === null || value.endDate >= value.startDate, {
    path: ['endDate'],
    message: 'End date cannot be before start date.',
  });
// Only the owner record needs the insertion order when it differs from date order.
export const injurySchema = sharedInjurySchema
  .safeExtend({ progressEntryOrder: z.array(idSchema).max(MAX_INJURY_PROGRESS).optional() })
  .refine(({ progress, progressEntryOrder: order }) => {
    if (!order) return true;
    const ids = new Set(order);
    return (
      ids.size === order.length &&
      order.length === progress?.length &&
      progress.every((p) => ids.has(p.id))
    );
  }, 'Check the entry order of injury progress updates.')
  .refine((injury) => {
    const latest = injury.progress?.at(-1);
    return !latest || injury.endDate === (latest.status === 'resolved' ? latest.date : null);
  }, 'Check the injury dates and latest progress update.');
export type Injury = z.infer<typeof injurySchema>;

export const importProvenanceSchema = z
  .object({
    sourceAccountId: z.string().min(1).max(512),
    source: z.string().min(1).max(255),
    restingHeartRateMayBeMinimum: z.boolean().optional(),
  })
  .strict();
const activitySportFields = {
  sport: sportSchema,
  sportSubgroup: sportSchema.nullable().optional(),
  sportResolution: z.enum(['resolved', 'unresolved']).optional(),
};
export const activitySchema = z
  .object({
    ...base,
    provider: activityProviderSchema,
    externalId: z.string().min(1).max(512),
    title: z.string().max(512),
    ...activitySportFields,
    /** Latest normalized provider classification, present while an owner correction is active. */
    importedSport: z.object(activitySportFields).strict().optional(),
    garminActivityType: z
      .object({
        typeKey: z.string().min(1).max(100),
        typeId: z.string().regex(/^\d+$/).nullable(),
        parentTypeId: z.string().regex(/^\d+$/).nullable(),
      })
      .strict()
      .optional(),
    appleHealth: z
      .object({
        recordingSource: text,
        workoutType: sportSchema,
        routeAvailable: z.boolean(),
        estimatedElevationMeters: nullableNumber,
      })
      .strict()
      .optional(),
    /** Device and track facts read from the original iGPSPORT FIT file. */
    igpsport: z
      .object({
        deviceName: text.nullable(),
        fitSport: z.string().max(100).nullable(),
        fitSubSport: z.string().max(100).nullable(),
        /** Uninterrupted one-second FIT records, before chart gap filling. */
        exactSampleGrid: z.boolean().optional(),
        routeAvailable: z.boolean(),
      })
      .strict()
      .optional(),
    /** Wall-clock seconds including pauses. durationSeconds can be timer time. */
    elapsedSeconds: z.number().positive().optional(),
    /** Only for an independently reported average on the full elapsed clock. */
    averagePowerBasis: z.literal('elapsed').optional(),
    averagePowerWatts: nullableNumber.optional(),
    trainerPartial: z.boolean().optional(),
    garminRouteAvailable: z.boolean().optional(),
    trainingStressScore: nullableNumber.optional(),
    intensityFactor: nullableNumber.optional(),
    normalizedPowerWatts: nullableNumber.optional(),
    startedAt: timestampSchema,
    localDate: dateSchema,
    dateSource: z.enum(['provider', 'inferred']),
    durationSeconds: nullableNumber,
    distanceMeters: nullableNumber,
    elevationMeters: nullableNumber,
    elevationLossMeters: nullableNumber.optional(),
    averageHeartRateBpm: nullableNumber,
    maxHeartRateBpm: nullableNumber.optional(),
    heartRateZoneSeconds: z.array(nullableNumber).length(5).nullable().optional(),
    provenance: importProvenanceSchema.optional(),
  })
  .strict();
export type Activity = z.infer<typeof activitySchema>;
export const healthMetricSchema = z.enum([
  'sleepDurationSeconds',
  'sleepDeepSeconds',
  'sleepLightSeconds',
  'sleepRemSeconds',
  'sleepAwakeSeconds',
  'sleepScore',
  'restingHeartRateBpm',
  'hrvMilliseconds',
  'bodyBattery',
  'steps',
  'stress',
  'recoveryPercent',
  'vo2max',
  'thresholdHeartRateBpm',
  'thresholdPaceSecondsPerKilometer',
  'trainingLoadAcute',
  'trainingLoadChronic',
  'trainingLoadRatioPercent',
]);
export const healthProviderSchema = z.enum(['garmin', 'coros']);
export type HealthProvider = z.infer<typeof healthProviderSchema>;
export const healthRecordSchema = z
  .object({
    ...base,
    provider: healthProviderSchema,
    externalId: z.string().min(1).max(512),
    metric: healthMetricSchema,
    localDate: dateSchema,
    measuredAt: timestampSchema.nullable(),
    value: nullableNumber,
    provenance: importProvenanceSchema.optional(),
  })
  .strict();
export type HealthRecord = z.infer<typeof healthRecordSchema>;
export const workspaceStateSchema = z
  .object({
    profile: profileSchema.nullable(),
    plans: z.array(planSchema),
    workouts: z.array(workoutSchema),
    notes: z.array(noteSchema),
    events: z.array(eventSchema),
    periods: z.array(periodSchema).default([]),
    racePlans: z.array(racePlanSchema).default([]),
    rehearsals: z.array(rehearsalSchema).default([]),
    raceScenarios: z.array(raceScenarioSchema).default([]),
    conditions: z.array(conditionRecordSchema).default([]),
    objectives: z.array(phaseObjectiveSchema).default([]),
    benchmarks: z.array(benchmarkSchema).default([]),
    raceLinks: z.array(raceLinkSchema).default([]),
    raceReviews: z.array(raceReviewSchema).default([]),
    injuries: z.array(injurySchema),
    activities: z.array(activitySchema),
    health: z.array(healthRecordSchema),
    objectiveReports: z.array(objectiveReportSchema).default([]),
  })
  .strict();
export type WorkspaceState = z.infer<typeof workspaceStateSchema>;
export const emptyWorkspace = (): WorkspaceState => ({
  profile: null,
  plans: [],
  workouts: [],
  notes: [],
  events: [],
  periods: [],
  racePlans: [],
  rehearsals: [],
  raceScenarios: [],
  conditions: [],
  objectiveReports: [],
  objectives: [],
  benchmarks: [],
  raceLinks: [],
  raceReviews: [],
  injuries: [],
  activities: [],
  health: [],
});

const existing = {
  id: idSchema.describe('Id of the existing record.'),
  expectedRevision: revisionSchema.describe(
    'Revision of the record when it was read. The command is refused if the record changed since.',
  ),
};
const createId = {
  id: idSchema
    .optional()
    .describe(
      'Optional UUID for the new record. A later command of the same batch can use it as schedule.planId.',
    ),
};
const nonemptyPatch = <T extends z.ZodRawShape>(schema: z.ZodObject<T>) =>
  schema
    .partial()
    .refine((patch) => Object.keys(patch).length > 0, 'An update must contain at least one field.');
// Patch schemas intentionally contain no defaults: omission must never erase existing values.
const planPatchSchema = nonemptyPatch(z.object(planFieldsWithoutDefaults).strict());
const workoutPatchSchema = nonemptyPatch(z.object(workoutFieldsWithoutDefaults).strict());
const notePatchSchema = nonemptyPatch(noteValuesSchema);
const profilePatchSchema = z
  .object({
    displayName: text,
    units,
    timezone: timezoneSchema,
    language: z.literal('en'),
    weekStartsOnPreference: weekStartsOnPreferenceSchema,
    goals: notes,
    weeklyAvailability,
    heartRateZones,
    ftpWatts,
    powerZonePercentFtp: powerZoneBoundsSchema,
    restingHeartRateBpm,
    maxHeartRateBpm,
    thresholdSources: thresholdSourcesSchema,
    nutrition: nutritionProfileSchema,
  })
  .strict()
  .partial();
const eventPatchFields = {
  title: text,
  date: dateSchema,
  kind: z.enum(['race', 'goal', 'other']),
  notes,
  priority: racePrioritySchema.nullable(),
  raceType: raceTypeSchema,
};
const eventPatchSchema = nonemptyPatch(
  z
    .object({
      ...eventPatchFields,
      raceEdition: raceEditionSchema.nullable(),
      resultDesignation: resultDesignationSchema.nullable(),
    })
    .strict(),
);
const periodPatchSchema = nonemptyPatch(z.object(periodFieldsWithoutDefaults).strict());
const injuryPatchSchema = nonemptyPatch(
  z
    .object({
      bodyPart: text,
      description: notes,
      startDate: dateSchema,
      endDate: dateSchema.nullable(),
      severity: z.enum(['mild', 'moderate', 'severe']),
      notes,
    })
    .strict(),
);
const planCreateCommand = z
  .object({ action: z.literal('plan.create'), values: planValuesSchema.extend(createId) })
  .strict();
const planUpdateCommand = z
  .object({ action: z.literal('plan.update'), ...existing, values: planPatchSchema })
  .strict();
const planDeleteCommand = z.object({ action: z.literal('plan.delete'), ...existing }).strict();
const planDuplicateCommand = z
  .object({
    action: z.literal('plan.duplicate'),
    ...existing,
    values: z
      .object({ ...createId, title: text, startDate: planFieldsWithoutDefaults.startDate })
      .strict(),
  })
  .strict();
const workoutCreateCommand = z
  .object({
    action: z.literal('workout.create'),
    values: workoutValuesSchema.safeExtend(createId),
  })
  .strict();
const workoutUpdateCommand = z
  .object({ action: z.literal('workout.update'), ...existing, values: workoutPatchSchema })
  .strict();
export const workoutSportCorrectionSchema = z
  .object({
    action: z.literal('workout.correctSport'),
    ...existing,
    expectedActivityRevision: revisionSchema
      .nullable()
      .describe('Revision of the already linked activity, or null for a manual result.'),
    values: z
      .object({
        sport: sportSchema,
        sportSubgroup: workoutFieldsWithoutDefaults.sportSubgroup,
      })
      .strict()
      .refine(validSportSelection, 'Choose a sport and a subgroup that belongs to it.'),
  })
  .strict();
export type WorkoutSportCorrection = z.infer<typeof workoutSportCorrectionSchema>;
const workoutDeleteCommand = z
  .object({ action: z.literal('workout.delete'), ...existing })
  .strict();
const workoutDuplicateCommand = z
  .object({
    action: z.literal('workout.duplicate'),
    ...existing,
    values: z.object({ ...createId, schedule: scheduleSchema, title: text.optional() }).strict(),
  })
  .strict();
const workoutReorderCommand = z
  .object({
    action: z.literal('workout.reorder'),
    date: dateSchema.describe('Day whose workouts are reordered.'),
    workouts: z
      .array(z.object(existing).strict())
      .min(1)
      .max(1000)
      .describe('Every workout of that day, exactly once, in the new order.'),
  })
  .strict();
const noteCreateCommand = z
  .object({ action: z.literal('note.create'), values: noteValuesSchema.extend(createId) })
  .strict();
const noteUpdateCommand = z
  .object({ action: z.literal('note.update'), ...existing, values: notePatchSchema })
  .strict();
const noteDeleteCommand = z.object({ action: z.literal('note.delete'), ...existing }).strict();
const agentEventCreateCommand = z
  .object({
    action: z.literal('event.create'),
    values: eventValuesSchema.safeExtend({ ...createId, kind: z.enum(['race', 'goal']) }),
  })
  .strict();
const agentEventUpdateCommand = z
  .object({
    action: z.literal('event.update'),
    ...existing,
    values: nonemptyPatch(
      z.object({ ...eventPatchFields, kind: z.enum(['race', 'goal']) }).strict(),
    ),
  })
  .strict();
const periodCreateCommand = z
  .object({ action: z.literal('period.create'), values: periodValuesSchema.extend(createId) })
  .strict();
const periodUpdateCommand = z
  .object({ action: z.literal('period.update'), ...existing, values: periodPatchSchema })
  .strict();
const periodDeleteCommand = z.object({ action: z.literal('period.delete'), ...existing }).strict();
export const AGENT_RACE_BRIEFING_CHARACTERS = 1500;
const agentRaceBriefing = z
  .string()
  .max(AGENT_RACE_BRIEFING_CHARACTERS)
  .describe(
    `Short race briefing in plain text, at most ${AGENT_RACE_BRIEFING_CHARACTERS} characters. Only what the other tabs do not already show.`,
  );
const agentRacePlanCreateCommand = z
  .object({
    action: z.literal('racePlan.create'),
    values: z
      .object({
        ...createId,
        eventId: racePlanSchema.shape.eventId,
        ...racePlanStrategyFields,
        briefing: agentRaceBriefing,
        ...racePlanAgentDayFields,
        courseId: racePlanCourseId,
      })
      .strict(),
  })
  .strict();
const agentRacePlanUpdateCommand = z
  .object({
    action: z.literal('racePlan.update'),
    ...existing,
    values: z
      .object({ ...racePlanStrategyFields, briefing: agentRaceBriefing })
      .strict()
      .partial()
      .extend({ ...racePlanAgentDayFields, courseId: racePlanCourseId }),
  })
  .strict();
const storedRacePlanLineFields = {
  assumptions: racePlanStoredLineFields.assumptions.optional(),
  openQuestions: racePlanStoredLineFields.openQuestions.optional(),
};
const storedRacePlanCreateFields = {
  ...storedRacePlanLineFields,
  briefing: racePlanStrategyFields.briefing,
};
const storedRacePlanUpdateFields = {
  ...storedRacePlanLineFields,
  briefing: racePlanStrategyFields.briefing.optional(),
};
const storedAgentRacePlanCreateCommand = z
  .object({
    action: z.literal('racePlan.create'),
    values: agentRacePlanCreateCommand.shape.values.extend(storedRacePlanCreateFields),
  })
  .strict();
const storedAgentRacePlanUpdateCommand = z
  .object({
    action: z.literal('racePlan.update'),
    ...existing,
    values: agentRacePlanUpdateCommand.shape.values.extend(storedRacePlanUpdateFields),
  })
  .strict();
const raceScenarioCreateCommand = z
  .object({
    action: z.literal('raceScenario.create'),
    values: z
      .object({
        ...createId,
        eventId: raceScenarioSchema.shape.eventId,
        ...raceScenarioFields,
      })
      .strict(),
  })
  .strict();
const agentRaceScenarioCreateCommand = z
  .object({
    action: z.literal('raceScenario.create'),
    values: z
      .object({
        ...createId,
        eventId: raceScenarioSchema.shape.eventId,
        courseId: racePlanCourseId,
        ...raceScenarioDraftFields,
        effortPercent: raceScenarioDraftFields.effortPercent.describe(
          'Effort adjustment of the estimated time in percent, in steps of 0.5: positive finishes later, negative earlier.',
        ),
        weatherPercent: raceScenarioDraftFields.weatherPercent.describe(
          'Weather adjustment of the estimated time in percent, in steps of 0.5: positive finishes later, negative earlier.',
        ),
        stops: raceScenarioDraftFields.stops.describe(
          'Only the aid stations whose stop differs from the race plan. Every other station keeps the stop of the plan.',
        ),
      })
      .strict(),
  })
  .strict();
const equipmentCommand = z
  .object({
    action: z.literal('equipmentPreferences.update'),
    expectedRevision: revisionSchema.describe('Current revision of the athlete profile.'),
    values: equipmentPreferencesSchema.describe(
      'Complete equipment settings only. Preserve unedited locations, items and preferences. Archive unwanted locations in place.',
    ),
  })
  .strict();
const agentProfileSetCommand = z
  .object({
    action: z.literal('profile.set'),
    expectedRevision: revisionSchema.describe(
      'Revision of the athlete profile when it was read (profile.revision). The command is refused if the profile changed since.',
    ),
    values: nonemptyPatch(
      z
        .object({
          goals: notes.describe(
            'Complete new text of the athlete goals. It replaces the saved text, so keep what is still true.',
          ),
          heartRateZones: heartRateZones.describe(
            'Zone upper bounds for cycling and for running, in ascending order. It replaces both lists, so send the one that does not change as it is.',
          ),
          restingHeartRateBpm: restingHeartRateBpm.describe(
            'Resting heart rate in beats per minute, or null to clear it. It must stay below the maximum heart rate.',
          ),
          maxHeartRateBpm: maxHeartRateBpm.describe(
            'Maximum heart rate in beats per minute, or null to clear it.',
          ),
          thresholdSources: thresholdSourcesSchema.describe(
            'Source and date of the maximum heart rate, the resting heart rate and the zones, as the profile reads them (profile.thresholdSources). It replaces the saved object, so send the entries that stay. A value you change without sending its entry loses the entry.',
          ),
        })
        .strict(),
    ),
  })
  .strict();
const preferencesCommand = z
  .object({
    action: z.literal('coachingPreferences.update'),
    expectedRevision: revisionSchema.describe('Current revision of the athlete profile.'),
    values: nonemptyPatch(coachingPreferencesSchema),
  })
  .strict();
const nutritionUpdateCommand = z
  .object({
    action: z.literal('nutrition.update'),
    expectedRevision: revisionSchema.describe(
      'Revision of the athlete profile when it was read (profile.revision). The command is refused if the profile changed since.',
    ),
    values: nonemptyPatch(
      z
        .object({
          ...nutritionProfileSchema.shape,
          products: nutritionProfileSchema.shape.products
            .min(1)
            .describe(
              'Products to add or replace, matched by id. Send each whole product. A product with a new id is added, and a product left out stays as it is. Products cannot be removed.',
            ),
        })
        .strict(),
    ),
  })
  .strict();
const logStrengthLoadsCommand = z
  .object({
    action: z.literal('workout.logStrengthLoads'),
    ...existing,
    loads: z
      .array(strengthLoadEdit)
      .min(1)
      .max(100)
      .refine(
        (loads) => new Set(loads.map((entry) => entry.exerciseId)).size === loads.length,
        'Include each exercise once.',
      )
      .describe('Edits to the named exercises only. Omitted entries keep their recorded loads.'),
  })
  .strict();
const completeWorkoutCommand = z
  .object({
    action: z.literal('workout.complete'),
    ...existing,
    values: completionInputSchema,
    exerciseSets: z
      .array(exerciseSetsEditSchema)
      .min(1)
      .max(100)
      .refine(
        (rows) => new Set(rows.map((row) => row.exerciseId)).size === rows.length,
        'Include each exercise once.',
      )
      .optional()
      .describe(
        'Patch only the reported exercises. Performed sets are independent of prescribed sets and weight.',
      ),
    distinctFrom: z
      .array(idSchema)
      .max(200)
      .optional()
      .describe(
        'For a new unplanned workout, IDs of same-day matches the athlete confirmed are different sessions.',
      ),
  })
  .strict();
const injuryCommands = [
  z
    .object({ action: z.literal('injury.create'), values: injuryValuesSchema.extend(createId) })
    .strict(),
  z
    .object({
      action: z.literal('injury.addProgress'),
      ...existing,
      values: injuryProgressSchema
        .omit({ status: true })
        .extend({ status: injuryProgressSchema.shape.status.exclude(['resolved']) }),
    })
    .strict(),
  z
    .object({
      action: z.literal('injury.updateProgress'),
      ...existing,
      progressId: idSchema,
      values: nonemptyPatch(injuryProgressSchema.omit({ id: true })),
    })
    .strict(),
  z
    .object({
      action: z.literal('injury.resolve'),
      ...existing,
      values: injuryProgressSchema.omit({ status: true }),
    })
    .strict(),
  z.object({ action: z.literal('injury.delete'), ...existing }).strict(),
] as const;
const agentCommandsWithoutScenarios = [
  ...injuryCommands,
  agentProfileSetCommand,
  preferencesCommand,
  equipmentCommand,
  planCreateCommand,
  planUpdateCommand,
  planDeleteCommand,
  planDuplicateCommand,
  workoutCreateCommand,
  workoutUpdateCommand,
  workoutDeleteCommand,
  workoutDuplicateCommand,
  workoutReorderCommand,
  completeWorkoutCommand,
  logStrengthLoadsCommand,
  noteCreateCommand,
  noteUpdateCommand,
  noteDeleteCommand,
  agentEventCreateCommand,
  agentEventUpdateCommand,
  periodCreateCommand,
  periodUpdateCommand,
  periodDeleteCommand,
  nutritionUpdateCommand,
  workoutSportCorrectionSchema,
] as const;
export const terrainLevelSchema = z.number().int().min(1).max(5);
export const RACE_EFFORT_CREATES_PER_PROPOSAL = 5;
export const RACE_EFFORT_DELETES_PER_PROPOSAL = 5;
const raceEffortCreateCommand = z
  .object({
    action: z.literal('raceEffort.create'),
    values: z
      .object({
        id: idSchema.optional().describe('Optional UUID for the new past effort.'),
        eventId: idSchema.describe(
          'Id of the race the effort is evidence for, one of scope.raceIds.',
        ),
        activityId: idSchema.describe(
          'Id of a running or hiking activity listed in routeActivities. Athlete Panel reads its route; never send coordinates or files.',
        ),
        title: z
          .string()
          .trim()
          .min(1)
          .max(160)
          .describe('Name of the past effort, as the owner reads it on the Course tab.'),
        movingSeconds: z
          .number()
          .int()
          .positive()
          .max(30 * 86400)
          .nullable()
          .describe(
            'Moving time in seconds as the activity lists it, or null to measure it from the route.',
          ),
        terrain: terrainLevelSchema.describe(
          'Terrain of that effort: 1 Smooth, 2 Stony, 3 Mountain, 4 Rocky, 5 Scrambling.',
        ),
      })
      .strict(),
  })
  .strict();
const raceEffortDeleteCommand = z
  .object({
    action: z.literal('raceEffort.delete'),
    id: idSchema.describe('Id of a past effort listed in the references of raceCourses.'),
  })
  .strict();
export const raceEffortCommandSchema = z.discriminatedUnion('action', [
  raceEffortCreateCommand,
  raceEffortDeleteCommand,
]);
export const agentCommandSchema = z.discriminatedUnion('action', [
  ...agentCommandsWithoutScenarios,
  agentRacePlanCreateCommand,
  agentRacePlanUpdateCommand,
  agentRaceScenarioCreateCommand,
]);
export const storedAgentCommandSchema = z.discriminatedUnion('action', [
  ...agentCommandsWithoutScenarios,
  storedAgentRacePlanCreateCommand,
  storedAgentRacePlanUpdateCommand,
  raceScenarioCreateCommand,
]);
export const AGENT_COMMAND_LIMIT = 1500;
export const AGENT_PROPOSAL_BYTES = 4 * 1024 * 1024;
export const agentCommandsSchema = z
  .array(agentCommandSchema)
  .min(1)
  .max(
    AGENT_COMMAND_LIMIT,
    'A proposal supports at most 1,500 commands. Reduce its size without silently shortening the requested program.',
  );
export const storedAgentCommandsSchema = z
  .array(storedAgentCommandSchema)
  .min(1)
  .max(AGENT_COMMAND_LIMIT);
// Only the submission envelope can authorize cleanup without commands.
export const submissionCommandList = z
  .array(
    z.discriminatedUnion('action', [
      ...agentCommandSchema.options,
      ...raceEffortCommandSchema.options,
      conditionCommandSchema,
      ...objectiveCommandSchema.options,
      ...benchmarkCommandSchema.options,
      raceLinkCommandSchema,
      raceFeedbackCommandSchema,
      raceResultCommandSchema,
      pastRaceCommandSchema,
    ]),
  )
  .max(
    AGENT_COMMAND_LIMIT,
    'A proposal supports at most 1,500 commands. Reduce its size without silently shortening the requested program.',
  );
export const agentProposalCommandsSchema = submissionCommandList.min(1);
export const storedAgentProposalCommandsSchema = z
  .array(
    z.discriminatedUnion('action', [
      ...storedAgentCommandSchema.options,
      ...raceEffortCommandSchema.options,
      conditionCommandSchema,
      ...objectiveCommandSchema.options,
      ...benchmarkCommandSchema.options,
      raceLinkCommandSchema,
      raceFeedbackCommandSchema,
      storedRaceResultCommandSchema,
      pastRaceCommandSchema,
    ]),
  )
  .min(1)
  .max(AGENT_COMMAND_LIMIT);
export const raceReviewCreateCommandSchema = z
  .object({
    action: z.literal('raceReview.create'),
    resultSource: publishedSourceSchema.optional(),
    values: reviewValuesSchema
      .partial()
      .extend({ ...createId, ...raceReviewIdentityFields })
      .strict(),
  })
  .strict();
export const ownerRacePlanCreateCommand = z
  .object({
    action: z.literal('racePlan.create'),
    values: z
      .object({
        ...createId,
        eventId: racePlanSchema.shape.eventId,
        target: racePlanTarget.optional(),
        briefing: racePlanAgentFields.briefing.default(''),
        pacing: racePlanAgentFields.pacing.default([]),
        assumptions: racePlanAgentFields.assumptions.default([]),
        openQuestions: racePlanAgentFields.openQuestions.default([]),
        startTime: racePlanDayFields.startTime.optional(),
        finishCutoff: racePlanDayFields.finishCutoff.optional(),
        stations: stationsInCourseOrder(racePlanStationCommandSchema).optional(),
        nutrition: racePlanDayFields.nutrition.optional(),
        gear: gearListWithOwnIds(racePlanGearCommandSchema).optional(),
        effortPercent: racePlanAssumptionFields.effortPercent.optional(),
        weatherPercent: racePlanAssumptionFields.weatherPercent.optional(),
        weatherNote: racePlanAssumptionFields.weatherNote.optional(),
        courseId: racePlanCourseId.default(null),
      })
      .strict(),
  })
  .strict();
export const ownerRacePlanUpdateCommand = z
  .object({
    action: z.literal('racePlan.update'),
    ...existing,
    values: nonemptyPatch(
      z
        .object({
          target: racePlanTarget,
          ...racePlanAgentFields,
          ...racePlanDayFields,
          ...racePlanAssumptionFields,
          stations: stationsInCourseOrder(racePlanStationCommandSchema),
          gear: gearListWithOwnIds(racePlanGearCommandSchema),
          courseId: racePlanCourseId,
        })
        .strict(),
    ),
  })
  .strict();
export const commandSchema = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('profile.set'),
      expectedRevision: revisionSchema.nullable(),
      values: profilePatchSchema,
    })
    .strict(),
  preferencesCommand,
  equipmentCommand,
  nutritionUpdateCommand,
  planCreateCommand,
  planUpdateCommand,
  planDeleteCommand,
  planDuplicateCommand,
  workoutCreateCommand,
  workoutUpdateCommand,
  workoutDeleteCommand,
  workoutDuplicateCommand,
  completeWorkoutCommand,
  z.object({ action: z.literal('workout.clearCompletion'), ...existing }).strict(),
  z.object({ action: z.literal('workout.link'), ...existing, activityId: idSchema }).strict(),
  z.object({ action: z.literal('workout.unlink'), ...existing }).strict(),
  logStrengthLoadsCommand,
  workoutReorderCommand,
  noteCreateCommand,
  noteUpdateCommand,
  noteDeleteCommand,
  z
    .object({ action: z.literal('event.create'), values: eventValuesSchema.safeExtend(createId) })
    .strict(),
  z.object({ action: z.literal('event.update'), ...existing, values: eventPatchSchema }).strict(),
  z.object({ action: z.literal('event.delete'), ...existing }).strict(),
  periodCreateCommand,
  periodUpdateCommand,
  periodDeleteCommand,
  ...objectiveCommandSchema.options,
  ...benchmarkCommandSchema.options,
  ownerRacePlanCreateCommand,
  ownerRacePlanUpdateCommand,
  z
    .object({
      action: z.literal('rehearsal.create'),
      values: z
        .object({
          ...createId,
          eventId: rehearsalSchema.shape.eventId,
          workoutId: rehearsalSchema.shape.workoutId,
          ...rehearsalFields,
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      action: z.literal('rehearsal.update'),
      ...existing,
      values: nonemptyPatch(z.object(rehearsalFields).strict()),
    })
    .strict(),
  z.object({ action: z.literal('rehearsal.delete'), ...existing }).strict(),
  raceScenarioCreateCommand,
  z
    .object({
      action: z.literal('raceScenario.update'),
      ...existing,
      values: nonemptyPatch(z.object(raceScenarioFields).strict()),
    })
    .strict(),
  z.object({ action: z.literal('raceScenario.delete'), ...existing }).strict(),
  raceReviewCreateCommandSchema,
  z
    .object({
      action: z.literal('raceReview.update'),
      resultSource: publishedSourceSchema.optional(),
      ...existing,
      values: nonemptyPatch(reviewValuesSchema.strict()),
    })
    .strict(),
  z.object({ action: z.literal('raceReview.delete'), ...existing }).strict(),
  ...injuryCommands,
  z.object({ action: z.literal('injury.update'), ...existing, values: injuryPatchSchema }).strict(),
  reportCommandSchema,
  workoutSportCorrectionSchema,
]);
export type AgentCommand = z.infer<typeof agentCommandSchema>;
export type StoredAgentCommand = z.infer<typeof storedAgentCommandSchema>;
export type RaceEffortCommand = z.infer<typeof raceEffortCommandSchema>;
export type Command = z.infer<typeof commandSchema>;
export type CommandInput = z.input<typeof commandSchema>;
export const commandsSchema = z.array(commandSchema).min(1).max(200);
export type EntityKind =
  | 'profile'
  | 'plan'
  | 'workout'
  | 'note'
  | 'event'
  | 'period'
  | 'racePlan'
  | 'rehearsal'
  | 'raceScenario'
  | 'condition'
  | 'objectiveReport'
  | 'objective'
  | 'benchmark'
  | 'raceLink'
  | 'raceReview'
  | 'injury'
  | 'activity'
  | 'health';
export type Entity =
  | Profile
  | Plan
  | Workout
  | Note
  | TrainingEvent
  | Period
  | RacePlan
  | Rehearsal
  | RaceScenario
  | ConditionRecord
  | ObjectiveReport
  | PhaseObjective
  | Benchmark
  | RaceLink
  | RaceReview
  | Injury
  | Activity
  | HealthRecord;
export type EntityChange = {
  entity: EntityKind;
  id: string;
  before: Entity | null;
  after: Entity | null;
  /** Derived dates make whole-plan schedule effects reviewable without denormalizing stored entities. */
  beforeEffectiveDate?: string | null;
  afterEffectiveDate?: string | null;
};
export type MutationResult = { state: WorkspaceState; changes: EntityChange[] };

const agentScopeFields = {
  from: dateSchema,
  to: dateSchema,
  includeNotes: z.boolean().default(false),
};
/** Inclusive floating dates; an unavailable leap-day anniversary clamps to February 28. */
export function addCalendarYears(date: string, years: number): string {
  dateSchema.parse(date);
  const year = Number(date.slice(0, 4)) + years;
  const monthDay = date.slice(5);
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return `${String(year).padStart(4, '0')}-${monthDay === '02-29' && !leap ? '02-28' : monthDay}`;
}
// Invert a forward anniversary limit. February 28 in the previous year would exclude leap day.
export function yearBeforeInclusive(end: string) {
  const start = addCalendarYears(end, -1);
  return addCalendarYears(start, 1) < end ? `${start.slice(0, 4)}-03-01` : start;
}
const boundedAgentDates = (scope: { from: string; to: string }) =>
  scope.from <= scope.to && (Date.parse(scope.to) - Date.parse(scope.from)) / 86400000 <= 120;
export const agentScopeSchema = z.object(agentScopeFields).refine(boundedAgentDates, {
  path: ['to'],
  message:
    'Legacy context ranges allow at most 121 inclusive days. Approve a new connection to plan further ahead.',
});
function calendarRange(scope: { from: string; to: string }, years: number, ctx: z.RefinementCtx) {
  if (!dateSchema.safeParse(scope.from).success || !dateSchema.safeParse(scope.to).success) return;
  const latest = addCalendarYears(scope.from, years);
  if (scope.to < scope.from || scope.to > latest)
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: `Choose an end date from ${scope.from} through ${latest}, inclusive (at most ${years} calendar ${years === 1 ? 'year' : 'years'}).`,
    });
}
export type AgentDates = { from: string | null; to: string | null };
export function agentDateLabel({ from, to }: AgentDates, format = (date: string) => date) {
  if (from === null) return to === null ? 'All dates' : `All history through ${format(to)}`;
  if (to === null) return `From ${format(from)} onward`;
  return `${format(from)} through ${format(to)}`;
}

export function includesAgentDate(range: AgentDates, date: string | null | undefined) {
  return (
    !!date && (range.from === null || date >= range.from) && (range.to === null || date <= range.to)
  );
}

function orderedDates({ from, to }: AgentDates, ctx: z.RefinementCtx) {
  if (from !== null && to !== null && from > to)
    ctx.addIssue({
      code: 'custom',
      path: ['to'],
      message: 'The end date must be on or after the start date.',
    });
}

export const MAX_RACES_PER_CONNECTION = 5;
/** A read window limits evidence, never the lifetime of the approved connection. */
export const planningWindowSchema = z
  .object({ from: dateSchema, to: dateSchema })
  .strict()
  .superRefine((v, ctx) => calendarRange(v, 1, ctx));
export type PlanningWindow = z.infer<typeof planningWindowSchema>;
const workoutDatesSchema = z
  .object({ from: dateSchema.nullable(), to: dateSchema.nullable() })
  .strict()
  .superRefine(orderedDates);
const requestedLogActionSchema = z.enum(['workout.complete', 'workout.logStrengthLoads']);
export const changeWorkoutDatesSchema = z
  .object({
    id: idSchema,
    previous: workoutDatesSchema,
    dates: workoutDatesSchema.refine(
      (dates) => (dates.from === null) === (dates.to === null),
      'Choose all dates or enter both dates.',
    ),
  })
  .strict();
export const planningScopeSchema = z
  .object({
    ...agentScopeFields,
    to: dateSchema.nullable().describe('Inclusive last proposal date, or null for no end date.'),
    // Absence must remain absent in saved scopes; old grants never gain permission.
    workoutDates: workoutDatesSchema
      .optional()
      .describe(
        'Explicit workout dates and rolling history on a private connection. Other planning dates and expiry are separate.',
      ),
    logOnly: requestedLogActionSchema.optional(),
    includeCoachingHistory: z.boolean().optional(),
    allowCoachingDecision: z.boolean().optional(),
    includeEquipmentPreferences: z.boolean().optional(),
    allowEquipmentPreferences: z.boolean().optional(),
    includeCoachingPreferences: z.boolean().optional(),
    allowCoachingPreferences: z.boolean().optional(),
    includeFollowUp: z.boolean().optional(),
    allowFeedback: z.boolean().optional(),
    injuryManagement: z
      .object({
        from: dateSchema,
        to: dateSchema,
        create: z.boolean().optional(),
        progress: z.boolean().optional(),
        correct: z.boolean().optional(),
        resolve: z.boolean().optional(),
        delete: z.boolean().optional(),
      })
      .strict()
      .superRefine((v, ctx) => calendarRange(v, 5, ctx))
      .optional(),
    allowEventCreation: z.boolean().optional(),
    allowPhaseChanges: z.boolean().optional(),
    objectives: z
      .object({ read: z.literal(true), propose: z.boolean(), outcomes: z.literal(true).optional() })
      .strict()
      .optional(),
    allowProfileChanges: z.boolean().optional(),
    allowNutritionChanges: z.boolean().optional(),
    allowRaceScenarios: z.boolean().optional(),
    allowStrengthLogs: z.boolean().optional(),
    allowWorkoutLogs: z.boolean().optional(),
    allowWorkoutSportCorrections: z.boolean().optional(),
    allowWorkoutActivityLinks: z
      .boolean()
      .optional()
      .describe(
        'Request owner-reviewed links to shared imported Garmin recordings. No provider access.',
      ),
    // Only an explicit library grant covers active originals outside the pinned selection.
    workoutFiles: z
      .object({
        library: z.literal(true).optional(),
        manage: z.literal(true).optional(),
        shared: z
          .array(z.object({ id: z.uuid(), revision: z.number().int().positive() }).strict())
          .max(24)
          .refine(
            (files) => new Set(files.map((file) => file.id)).size === files.length,
            'Select each file once.',
          ),
      })
      .strict()
      .optional(),
    raceIds: z
      .array(idSchema)
      .min(1)
      .max(MAX_RACES_PER_CONNECTION)
      .refine((ids) => new Set(ids).size === ids.length, 'Choose each race once.')
      .optional(),
    includeRehearsals: z.boolean().optional(),
    includeRaceLessons: z.boolean().optional(),
  })
  .strict()
  .superRefine((scope, ctx) => {
    orderedDates(scope, ctx);
    const files = scope.workoutFiles;
    if (files?.library && (scope.logOnly || files.shared.length))
      ctx.addIssue({
        code: 'custom',
        path: ['workoutFiles', 'library'],
        message: 'Whole library access requires general planning and cannot include a selection.',
      });
    if (files?.manage && (scope.logOnly || (!files.library && !files.shared.length)))
      ctx.addIssue({
        code: 'custom',
        path: ['workoutFiles', 'manage'],
        message:
          'File management requires library access or selected files and general planning access.',
      });
    if (scope.logOnly) {
      if (scope.to === null)
        ctx.addIssue({
          code: 'custom',
          path: ['to'],
          message: 'Choose the workout dates for a logging connection.',
        });
      else calendarRange({ from: scope.from, to: scope.to }, 1, ctx);
    }
    if (
      (scope.allowEquipmentPreferences && !scope.includeEquipmentPreferences) ||
      (scope.logOnly && scope.includeEquipmentPreferences) ||
      (scope.allowCoachingPreferences && !scope.includeCoachingPreferences) ||
      (scope.logOnly &&
        (scope.includeCoachingPreferences ||
          scope.includeCoachingHistory ||
          scope.allowCoachingDecision))
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Preference changes require shared coaching preferences in a general connection.',
      });
    if (
      (scope.injuryManagement && !scope.includeFollowUp) ||
      (scope.allowFeedback && (!scope.allowWorkoutLogs || !scope.includeFollowUp))
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Share progress and feedback to manage injuries. Feedback changes also require workout logging.',
      });
    if (
      scope.logOnly &&
      (scope.allowWorkoutSportCorrections ||
        scope.allowWorkoutActivityLinks ||
        scope.workoutDates ||
        scope.raceIds ||
        (scope.workoutFiles && scope.logOnly !== 'workout.complete') ||
        scope.includeFollowUp ||
        scope.allowEventCreation ||
        scope.objectives ||
        scope.allowPhaseChanges ||
        scope.allowProfileChanges ||
        scope.includeNotes ||
        !scope.allowStrengthLogs ||
        !!scope.allowWorkoutLogs !== (scope.logOnly === 'workout.complete'))
    )
      ctx.addIssue({
        code: 'custom',
        message: 'Choose a general profile to share more than workout logging.',
      });
    if (scope.includeRaceLessons !== undefined && !scope.raceIds)
      ctx.addIssue({
        code: 'custom',
        path: ['includeRaceLessons'],
        message: 'Lessons from past race reviews can only be shared with a race connection.',
      });
    if (scope.allowNutritionChanges !== undefined && !scope.raceIds)
      ctx.addIssue({
        code: 'custom',
        path: ['allowNutritionChanges'],
        message: 'Nutrition changes can only be allowed for a race connection.',
      });
    if (scope.allowRaceScenarios !== undefined && !scope.raceIds)
      ctx.addIssue({
        code: 'custom',
        path: ['allowRaceScenarios'],
        message: 'Race scenarios can only be shared with a race connection.',
      });
  });
import { activityComparisonGrantSchema, describeActivityComparison } from './activity-comparison';
export const historyCategorySchema = z.enum(['activities', 'health', 'training', 'context']);
export const historyScopeSchema = z
  .object({
    includePerformedExercises: z.boolean().optional(),
    includeFollowUp: z.boolean().optional(),
    ...agentScopeFields,
    from: dateSchema
      .nullable()
      .describe('Inclusive first history date, or null for all prior history.'),
    categories: z
      .array(historyCategorySchema)
      .max(4)
      .refine((v) => new Set(v).size === v.length, 'Choose each category once.'),
    weekStartsOn: z.union([z.literal(0), z.literal(1)]),
    conditions: conditionGrantSchema.optional(),
    activityComparisons: activityComparisonGrantSchema.optional(),
    benchmarks: benchmarkGrantSchema.optional(),
    raceMatching: matchingGrantSchema.optional(),
    raceHistory: raceHistoryGrantSchema.optional(),
  })
  .strict()
  .superRefine(orderedDates)
  .refine(
    (h) =>
      !h.conditions ||
      h.categories.includes('training') ||
      h.categories.includes('activities') ||
      !!h.raceHistory?.read,
    'Conditions need shared efforts.',
  )
  .refine(
    (h) => !h.activityComparisons || h.categories.includes('activities'),
    'Activity comparisons require recorded activities.',
  )
  .refine(
    (h) => !h.raceHistory?.raceAnalysis || h.categories.includes('activities'),
    'Recording analysis requires recorded activity history.',
  )
  .refine(
    (h) => h.categories.length > 0 || !!h.raceHistory,
    'Choose history data or race history.',
  );
const accessFields = {
  raceProposalStatus: z.literal(true).optional(),
  version: z.literal(2),
  history: historyScopeSchema.nullable(),
  planning: planningScopeSchema.nullable(),
};
const hasCapability = (v: { history: unknown; planning: unknown }) =>
  Boolean(v.history || v.planning);
export const agentAccessSchema = z
  .object(accessFields)
  .strict()
  .refine(hasCapability, 'Choose historical review, training proposals, or both.');
export const grantScopeSchema = z.union([agentAccessSchema, agentScopeSchema.strict()]);
export type GrantScope = z.infer<typeof grantScopeSchema>;
export type PlanningScope = z.infer<typeof planningScopeSchema>;
export type HistoryScope = z.infer<typeof historyScopeSchema>;
export function planningScope(scope: GrantScope): PlanningScope | null {
  return 'version' in scope ? scope.planning : scope;
}
export function historicalScope(scope: GrantScope): HistoryScope | null {
  return 'version' in scope ? scope.history : null;
}
export function workoutProposalDates(scope: PlanningScope): AgentDates {
  return scope.workoutDates ?? { from: scope.from, to: scope.to };
}

/** Project a saved approval onto the athlete's local day. Never infer new rights from a profile. */
export function effectiveAgentAccess(scope: GrantScope, today: string): GrantScope {
  if (!('version' in scope) || !scope.planning?.workoutDates || !scope.history) return scope;
  const { from, to } = scope.planning.workoutDates;
  const history = scope.history;
  const first = from && (!history.from || from > history.from) ? from : history.from;
  const last = to && to < today ? to : today;
  if (first && first > last) return { ...scope, history: null };
  // Separate race permissions may be narrower than the shared evidence. Never roll them forward.
  const projected = { ...history, from: first, to: last };
  if (projected.raceHistory) {
    const read = projected.raceHistory;
    const start = first && first > read.from ? first : read.from;
    const end = last < read.to ? last : read.to;
    if (start > end) delete projected.raceHistory;
    else {
      const race = { ...read, from: start, to: end };
      if (race.managePastRaces) {
        const { from, to } = race.managePastRaces;
        if (from > end || to < start) delete race.managePastRaces;
        else race.managePastRaces = { from: from < start ? start : from, to: to > end ? end : to };
      }
      projected.raceHistory = race;
    }
  }
  return { ...scope, history: projected };
}

export function describeAgentDates(
  scope: GrantScope,
  today: string,
  format = (day: string) => day,
) {
  const planning = planningScope(scope);
  const history = historicalScope(effectiveAgentAccess(scope, today));
  const dates = planning && workoutProposalDates(planning);
  return {
    history: history
      ? agentDateLabel(history, format)
      : planning?.workoutDates && historicalScope(scope)
        ? 'No history yet'
        : 'Off',
    proposals: !dates
      ? 'Off'
      : dates.from === null && dates.to === null
        ? 'All past and future workouts'
        : agentDateLabel(dates, format),
    rolling:
      !!planning?.workoutDates && !!historicalScope(scope) && (!dates?.to || dates.to > today),
  };
}
export function readableActivityDates(access: GrantScope): AgentDates[] {
  const planning = planningScope(access);
  const history = historicalScope(access);
  return [
    ...(planning !== null && !planning.workoutDates ? [planning] : []),
    ...(history !== null && history.categories.includes('activities') ? [history] : []),
  ];
}
export const canReadActivityDate = (access: GrantScope, date: string) =>
  readableActivityDates(access).some((dates) => includesAgentDate(dates, date));
export const AGENT_GRANT_EXPIRY_HOURS = { week: 7 * 24, month: 30 * 24 };
const grantMetadata = {
  label: z.string().trim().min(1).max(100),
  expiresInHours: z
    .number()
    .positive()
    .max(AGENT_GRANT_EXPIRY_HOURS.month)
    .default(AGENT_GRANT_EXPIRY_HOURS.week),
};
const legacyGrant = z
  .object({ ...grantMetadata, ...agentScopeFields })
  .strict()
  .refine(boundedAgentDates, 'Legacy context ranges allow at most 121 inclusive days.');
const modernGrant = z
  .object({ ...grantMetadata, ...accessFields })
  .strict()
  .refine(hasCapability, 'Choose at least one capability.');
export const agentGrantValuesSchema = z.union([modernGrant, legacyGrant]);
/** Strip only approval metadata; never interpret a modern grant as a legacy shared scope. */
export function scopeFromGrant(input: z.infer<typeof agentGrantValuesSchema>): GrantScope {
  return 'version' in input
    ? agentAccessSchema.parse({
        version: input.version,
        ...(input.raceProposalStatus && { raceProposalStatus: true }),
        history: input.history,
        planning: input.planning,
      })
    : agentScopeSchema.parse(input);
}
export const requestedWorkoutLogSchema = z
  .object({
    action: requestedLogActionSchema,
    performedDate: dateSchema,
  })
  .strict();
export type RequestedWorkoutLog = z.infer<typeof requestedWorkoutLogSchema>;
export const agentConnectionStartSchema = z
  .object({
    label: z.string().trim().min(1).max(100),
  })
  .strict();
export const renewConnectionSchema = z
  .object({
    id: idSchema,
    review: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export const agentConnectionIdSchema = z.object({ id: idSchema }).strict();
const approvalFields = { id: idSchema, code: z.string().regex(/^[A-F0-9]{4}-[A-F0-9]{4}$/) };
export const agentConnectionApprovalSchema = z.union([
  modernGrant.safeExtend({ ...approvalFields, reviewedAt: timestampSchema.optional() }),
  legacyGrant.safeExtend(approvalFields),
]);
export const agentConnectionStartedSchema = z.object({
  id: idSchema,
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code: z.string().regex(/^[A-F0-9]{4}-[A-F0-9]{4}$/),
  expiresAt: timestampSchema,
  pollIntervalSeconds: z.literal(2),
});
export const agentRoleSchema = z.enum(['Full coaching', 'Analyse', 'Plan']);
export const agentConnectionStatusSchema = z.object({
  role: agentRoleSchema.optional(),
  reviewedAt: timestampSchema.optional(),
  id: idSchema,
  label: z.string(),
  requestedLog: requestedWorkoutLogSchema.optional(),
  expiresAt: timestampSchema,
  status: z.enum(['pending', 'approved', 'denied', 'cancelled', 'expired']),
  grant: z
    .union([
      z.object({ ...accessFields, id: idSchema, label: z.string(), expiresAt: timestampSchema }),
      z.object({
        ...agentScopeFields,
        id: idSchema,
        label: z.string(),
        expiresAt: timestampSchema,
      }),
    ])
    .nullable(),
});
export const agentAccessStatusSchema = z.object({
  grant: agentConnectionStatusSchema.shape.grant.unwrap(),
  today: dateSchema,
});
export type AgentConnectionStatus = z.infer<typeof agentConnectionStatusSchema>;

const joinedRaceTitles = (
  raceIds: readonly string[],
  raceTitles: Readonly<Record<string, string>>,
) =>
  raceIds.every((id) => raceTitles[id])
    ? new Intl.ListFormat('en').format(raceIds.map((id) => raceTitles[id]!))
    : raceIds.length === 1
      ? 'the selected race'
      : `the ${raceIds.length} selected races`;
export function describeRaceMatching(
  matching: NonNullable<HistoryScope['raceMatching']>,
  raceTitles: Readonly<Record<string, string>>,
) {
  const races =
    matching.raceIds === 'all'
      ? 'all past races in shared history'
      : joinedRaceTitles(matching.raceIds, raceTitles);
  return `Past race matching for ${races}. Candidate summaries shared. Link proposals ${matching.propose ? 'allowed' : 'off'}. Provider route imports ${matching.importRoutes ? 'only when you apply a proposal' : 'off'}.`;
}
export function describeRaceHistory(
  historyRead: NonNullable<HistoryScope['raceHistory']>,
  categories: HistoryScope['categories'],
  raceTitles: Readonly<Record<string, string>>,
) {
  return `Race history · ${historyRead.from} – ${historyRead.to} · ${historyRead.raceIds === 'all' ? 'all races in these dates' : joinedRaceTitles(historyRead.raceIds, raceTitles)}. Read status and completeness. Compare selected races using only shared fields. ${historyRead.managePastRaces ? 'Manage past races · ' + historyRead.managePastRaces.from + ' – ' + historyRead.managePastRaces.to + '. Propose missing race entries only. Each creation requires owner review. ' : 'Past race creation excluded. '}${historyRead.raceAnalysis ? 'Read recording coverage, timing, gaps and pauses. ' + (historyRead.raceSensors ? 'Heart rate and cadence coverage included.' : 'Heart rate and cadence coverage excluded.') + (historyRead.raceAnalysis.intervals ? ' Read bounded intervals for time, distance, ascent, descent and pace.' + (historyRead.raceSensors?.intervals ? ' Interval heart rate and cadence averages included.' : ' Interval sensor averages excluded.') : ' Interval comparison excluded.') + (historyRead.raceAnalysis.splits ? ' Read recorded splits, terrain and pacing comparisons.' + (historyRead.raceSensors?.splits ? ' Split heart rate and cadence averages included.' : ' Split sensor averages excluded.') : ' Recorded splits excluded.') + ' Race analysis alone excludes raw samples and GPS coordinates.' : 'Recording analysis excluded.'} ${historyRead.raceIntake ? 'Race intake shared (read only).' : 'Race intake excluded.'} ${historyRead.raceFeedback ? 'Race feedback shared. ' + (historyRead.raceFeedback.propose ? 'Race feedback proposals allowed.' : 'Read-only feedback.') : 'Race feedback excluded.'} Result metrics ${historyRead.raceResults ? 'included' : 'excluded'}. Watch metrics ${categories.includes('activities') ? 'included' : 'excluded'}. ${historyRead.raceResults?.structured ? 'Official results and plan comparison shared.' : ''} ${historyRead.raceResults?.published ? 'Published classifications, statistics, source links and selected competitor references shared.' : 'Published evidence excluded.'} ${historyRead.raceResults?.propose ? 'Result proposals allowed.' : 'Result proposals excluded.'} ${historyRead.raceLessons?.propose ? 'Lesson suggestions allowed.' : ''}`;
}
/** Proposal scopes that can be approved without any planning period. */
export function historyProposalLabel(history: HistoryScope | null) {
  return [
    history?.conditions?.propose && 'Effort reports',
    history?.benchmarks?.define && 'Benchmark protocols',
    history?.benchmarks?.link && 'Benchmark attempt links',
    history?.raceHistory?.managePastRaces && 'Past races',
    history?.raceHistory?.raceResults?.propose && 'Race results',
    history?.raceHistory?.raceFeedback?.propose && 'Race feedback',
    history?.raceMatching?.propose && 'Race recording links',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function describeAgentAccess(
  scope: GrantScope,
  raceTitles: Readonly<Record<string, string>> = {},
  today = historicalScope(scope)?.to,
): string[] {
  const planning = planningScope(scope),
    history = historicalScope(today ? effectiveAgentAccess(scope, today) : scope);
  return [
    ...('version' in scope && scope.raceProposalStatus
      ? [
          'Read decisions and review links for this connection’s proposals on shared races. Only you can apply, reject or undo.',
        ]
      : []),
    ...(history
      ? [
          ...(history.raceMatching ? [describeRaceMatching(history.raceMatching, raceTitles)] : []),
          ...(history.raceHistory
            ? [describeRaceHistory(history.raceHistory, history.categories, raceTitles)]
            : []),
          ...(history.conditions ? [describeConditions(history.conditions)] : []),
          ...(history.activityComparisons
            ? [describeActivityComparison(history.activityComparisons)]
            : []),
          ...(history.benchmarks ? [describeBenchmarks(history.benchmarks)] : []),
          ...(history.includePerformedExercises && history.categories.includes('training')
            ? [
                'Share performed strength exercises, loads and repetitions. Compare recorded sets, equipment and holds.',
              ]
            : []),
          ...(history.includeFollowUp
            ? ['Share historical injury progress and workout feedback within selected categories.']
            : []),
          ...(history.categories.length
            ? [
                `Historical review: ${agentDateLabel(history)}; ${history.categories.join(', ')}; ${history.includeNotes ? 'private notes included' : 'private notes excluded'}; weeks start ${history.weekStartsOn === 0 ? 'Sunday' : 'Monday'}.`,
              ]
            : []),
        ]
      : []),
    ...(planning
      ? [
          ...(planning.includeCoachingHistory
            ? ['Share the ten most recent visible, applied coaching decisions across programs.']
            : []),
          ...(planning.allowCoachingDecision
            ? ['Propose a coaching decision to remember with a training plan.']
            : []),
          ...(planning.includeEquipmentPreferences
            ? [
                planning.allowEquipmentPreferences
                  ? 'Share training locations, equipment and preferences and propose updates.'
                  : 'Share training locations, equipment and preferences for reading only.',
              ]
            : []),
          ...(planning.includeCoachingPreferences
            ? [
                planning.allowCoachingPreferences
                  ? 'Share coaching preferences and propose updates.'
                  : 'Share coaching preferences for reading only.',
              ]
            : []),
          ...(planning.includeFollowUp ? ['Share injury progress and workout feedback.'] : []),
          ...(planning.allowFeedback ? ['Propose workout feedback.'] : []),
          ...(planning.injuryManagement
            ? [
                `Injury management: ${planning.injuryManagement.from} through ${planning.injuryManagement.to} · ${
                  Object.entries(planning.injuryManagement)
                    .filter(([, v]) => v === true)
                    .map(([k]) => k)
                    .join(', ') || 'read only'
                }.`,
              ]
            : []),
          ...(planning.logOnly ? ['Only requested workout logging actions can be proposed.'] : []),
          ...(planning.workoutDates
            ? [
                `Workout proposals: ${agentDateLabel(planning.workoutDates)}. New records are shared through your local day within these dates. Applying requires active access.`,
              ]
            : []),
          `${planning.workoutDates ? 'Other planning' : 'Training proposals'}: ${agentDateLabel(planning)}; profile, training, events, injuries${planning.workoutDates ? '' : ', activities and health'}; ${planning.includeNotes ? 'private notes included' : 'private notes excluded'}.`,
          `Create and change races and goals: ${planning.allowEventCreation === true ? 'permitted within the proposal dates' : 'not permitted'}.`,
          `Change goals and heart rate settings: ${planning.allowProfileChanges === true ? 'permitted, for the goals text, heart rate zones, resting and maximum heart rate' : 'not permitted'}.`,
          ...(planning.objectives
            ? [
                ...(planning.objectives.outcomes
                  ? ['Read phase objectives and outcomes in shared training history.']
                  : []),
                'Read phase objectives within the proposal dates. ' +
                  (planning.objectives.propose
                    ? 'Propose creating, revising and retiring objectives.'
                    : 'Read only.'),
              ]
            : []),
          `Change plan phases: ${planning.allowPhaseChanges === true ? 'permitted for phases within the proposal dates' : 'not permitted'}.`,
          ...(planning.allowWorkoutSportCorrections
            ? [
                'Propose sport and subgroup corrections for completed and partial workouts. Recordings stay linked and unchanged.',
              ]
            : []),
          ...(planning.allowStrengthLogs && planning.allowWorkoutLogs
            ? ['Propose corrections to reported weights and sets.']
            : []),
          ...(planning.allowWorkoutActivityLinks
            ? [
                'Propose Garmin links to workouts using shared recorded activities. You choose each match before applying.',
              ]
            : []),
          planning.allowWorkoutLogs
            ? 'Log workouts: permitted for workouts performed within the proposal dates, including weights, sets and reps.'
            : `Log strength loads: ${planning.allowStrengthLogs === true ? 'permitted for workouts performed within the proposal dates' : 'not permitted'}.`,
          planning.raceIds
            ? `Race preparation for ${joinedRaceTitles(planning.raceIds, raceTitles)}: course summary, race plan, ${planning.includeRehearsals === true ? 'fueling rehearsals, ' : ''}${planning.includeRaceLessons === true ? 'your lessons from past race reviews (with the titles and dates of your other races), ' : ''}your nutrition profile (products, carry capacity, preferences, hourly amounts you take and aim for) shared, race plan proposals permitted.`
            : 'Race preparation: not permitted.',
          `Change nutrition settings: ${planning.allowNutritionChanges === true ? 'permitted, to add or change products, carry capacity, preferences and the hourly amounts you take and aim for (never to remove a product)' : 'not permitted'}.`,
          ...(planning.workoutFiles
            ? [
                planning.workoutFiles.library
                  ? 'Can search and download all active workout PDFs and images, including future additions. Can propose attachments.' +
                    (planning.workoutFiles.manage
                      ? ' Can see permitted attachment locations and propose replacements, removals and separately confirmed deletion of unused originals.'
                      : '')
                  : `Workout file proposals permitted. Shared library files: ${planning.workoutFiles.shared.length}. ${planning.workoutFiles.manage ? 'Shares metadata and approved attachment locations. May propose replacements, detaching and confirmed deletion of unused selected files.' : 'Only their metadata is shared.'}`,
              ]
            : []),
          `Race scenarios: ${planning.allowRaceScenarios === true ? 'shared, with the effort, weather and weather note of the race plan, and the assistant can propose new ones (never applied to the plan)' : 'not shared, and none can be proposed'}.`,
        ]
      : history?.raceHistory?.managePastRaces
        ? ['Past race drafts require your confirmation.']
        : history?.raceHistory?.raceFeedback?.propose
          ? ['Race feedback drafts require your confirmation.']
          : history?.raceHistory?.raceResults?.propose
            ? [
                'Result drafts require your confirmation of the official facts before you apply them.',
              ]
            : historyProposalLabel(history)
              ? ['Proposals · ' + historyProposalLabel(history) + '. You approve every change.']
              : ['Proposal submission is not permitted.']),
    'Applying training changes requires your review and explicit approval in Athlete Panel.',
  ];
}
