import { z } from 'zod';
import { dateSchema, idSchema, timestampSchema } from './domain';
import { criticalPowerModelSchema } from './power';
import { cyclingPacingPlanSchema } from './cycling-pacing';
import { weatherProviders } from './race-weather';

/**
 * The power axis of a race review: what the pacing plan asked for against what the athlete
 * actually held, section by section, and where the work capacity went.
 */
const watts = z.number().finite().nonnegative().max(2500);
const seconds = z.number().finite().nonnegative();

/**
 * The pacing plan as it stood when the race review was started, frozen in the same
 * transaction that creates the review. A race review already freezes the race plan so that
 * later edits cannot rewrite history; this does the same for the pacing plan, which the
 * power axis of the review compares against. The whole plan is kept, not a summary of it,
 * so what is compared and what was frozen cannot drift apart.
 */
export const racePacingSnapshotSchema = z
  .object({
    /**
     * The review this was frozen for. Required, and matched against the review in force
     * before the row is used: starting a review rewrites the row, but deleting a review and
     * creating another goes through Training alone, which never reaches this plugin, so a
     * row keyed by race only would be handed to the replacement as its own history.
     */
    reviewId: idSchema,
    frozenAt: timestampSchema,
    /** The course revision the targets were solved against. */
    courseRevision: z.number().int().nonnegative(),
    courseMeters: z.number().finite().nonnegative(),
    plan: cyclingPacingPlanSchema,
    /** The forecast those targets carry, when one applied at the time. */
    forecast: z
      .object({
        provider: z.enum(weatherProviders),
        readAt: timestampSchema,
        /** True only while that forecast was read before the race started. */
        prediction: z.boolean(),
        sectionsCovered: z.number().int().nonnegative(),
      })
      .strict()
      .nullable(),
  })
  .strict();
export type RacePacingSnapshot = z.infer<typeof racePacingSnapshotSchema>;

/**
 * Which plan the comparison was made against. `frozen` is the plan the review froze;
 * `current` is the plan saved now, offered as a what-if and never as the record.
 */
export const powerReviewBases = ['frozen', 'current'] as const;
export type PowerReviewBasis = (typeof powerReviewBases)[number];

export const racePowerReviewRequestSchema = z
  .object({
    raceId: idSchema,
    /** Defaults to the frozen plan: the record, not a recalculation. */
    against: z.enum(powerReviewBases).default('frozen'),
  })
  .strict();
export type RacePowerReviewRequest = z.infer<typeof racePowerReviewRequestSchema>;

/**
 * How a section was ridden against its target range.
 *
 * A section the plan asks to coast carries no target, so nothing there can be under or over
 * it. The three outcomes are still different things and are named differently: `coasted` is
 * a measured near-zero, `pedalled` is measured power on ground the plan did not ask for it
 * on — not a fault, and never reported as one — and `unmeasured` is no reading at all,
 * which is the one state that must never be dressed up as riding to plan.
 */
export const ridingVerdicts = [
  'under',
  'inside',
  'over',
  'coasted',
  'pedalled',
  'unmeasured',
] as const;
export type RidingVerdict = (typeof ridingVerdicts)[number];
export const ridingVerdictLabels: Record<RidingVerdict, string> = {
  under: 'Under the plan',
  inside: 'As planned',
  over: 'Over the plan',
  coasted: 'Coasted, as planned',
  pedalled: 'Pedalled, no target set',
  unmeasured: 'No power recorded here',
};
/**
 * Average watts at or below this read as coasting on a section with no target. A power
 * meter on a freewheeling bike does not read a clean zero, and a section averaging a couple
 * of watts was not pedalled. A product assumption, said on screen.
 */
export const coastingWatts = 5;

/**
 * A section is counted as ridden to plan while the held power stays inside the target range.
 * Outside it, the gap is stated in watts and never softened into a grade.
 */
export const racePowerSectionSchema = z
  .object({
    sectionId: idSchema,
    index: z.number().int().nonnegative(),
    fromMeters: z.number().finite().nonnegative(),
    toMeters: z.number().finite().nonnegative(),
    /** Null on a descent, which the plan asks to coast. */
    plannedWatts: z.object({ low: watts, high: watts }).nullable(),
    /** Null where the recording carries no sample inside this section. */
    heldWatts: watts.nullable(),
    heldSeconds: seconds.nullable(),
    plannedSeconds: seconds,
    verdict: z.enum(ridingVerdicts),
    /** Watts above the top of the range, or below its bottom; zero inside it. */
    differenceWatts: z.number().finite(),
    /** Work capacity left at the end of the section, replayed over the power actually held. */
    workCapacityLeftJoules: z.number().finite().nullable(),
  })
  .strict();
export type RacePowerSection = z.infer<typeof racePowerSectionSchema>;

export const racePowerReviewSchema = z
  .object({
    race: z.object({ id: idSchema, title: z.string(), date: dateSchema }).strict(),
    /** The recording the review is attached to, when there is one. */
    activity: z.object({ id: idSchema, startedAt: timestampSchema }).strict().nullable(),
    sections: z.array(racePowerSectionSchema).max(200),
    /** Whole-ride figures, which stand even when no section can be aligned. */
    plannedSeconds: seconds.nullable(),
    heldSeconds: seconds.nullable(),
    plannedAverageWatts: watts.nullable(),
    heldAverageWatts: watts.nullable(),
    model: criticalPowerModelSchema.nullable(),
    /** The lowest the work capacity went, planned against replayed over the held power. */
    plannedLowestWorkCapacityJoules: z.number().finite().nullable(),
    heldLowestWorkCapacityJoules: z.number().finite().nullable(),
    /** The section where each reached its lowest, so the two can be compared by place. */
    plannedLowestAtSectionId: idSchema.nullable(),
    heldLowestAtSectionId: idSchema.nullable(),
    sectionsAligned: z.number().int().nonnegative(),
    /** Which plan this comparison was made against. */
    comparedAgainst: z.enum(powerReviewBases),
    /** When the plan compared was frozen, or null when none was. */
    frozenAt: timestampSchema.nullable(),
    /**
     * True when the plan saved now differs from the frozen one, so the what-if view would
     * say something else. The record stays what was frozen.
     */
    planChangedSinceFreeze: z.boolean(),
    /**
     * True when the review was started more than a day after the race: the plan it froze
     * may already have been edited before the freeze, so the freeze guarantees nothing
     * about what was actually ridden on.
     */
    snapshotIsLate: z.boolean(),
    /** True when no plan was frozen at all, as for a review started before freezing existed. */
    withoutSnapshot: z.boolean(),
    /** Why there is nothing to compare yet, in the athlete's own terms. */
    reasons: z.array(z.string()),
    explanations: z.array(z.string()),
  })
  .strict();
export type RacePowerReview = z.infer<typeof racePowerReviewSchema>;
