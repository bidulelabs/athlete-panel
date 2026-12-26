import { raceProposalHintSchema } from './race-proposals';
import { resultSummarySchema } from './race-results';
import { z } from 'zod';
import { raceTypeSchema } from './race-type';

const measurement = z.number().nonnegative().nullable();
const destination = z.string().startsWith('/races?race=');
export const raceOverviewSchema = z
  .object({
    raceId: z.uuid(),
    title: z.string(),
    date: z.iso.date(),
    type: raceTypeSchema,
    state: z.enum(['upcoming', 'raceDay', 'past', 'reviewed']),
    ownerPath: destination,
    dateConflict: z.literal(true).optional(),
    actions: z.array(
      z
        .object({
          label: z.string(),
          path: z.union([destination, z.string().regex(/^\/agent\?proposal=[a-f0-9-]{36}$/)]),
        })
        .strict(),
    ),
    proposalStatus: z.array(raceProposalHintSchema).optional(),
    proposals: z.array(
      z.enum(['racePlan', 'raceLink', 'raceResult', 'raceLessons', 'raceFeedback']),
    ),
    preparation: z
      .object({
        daysToStart: z.number().int().nonnegative(),
        target: z.string(),
        startTime: z.string().nullable(),
        openingEffort: z.string().nullable(),
        briefingWritten: z.boolean(),
        pacingWritten: z.boolean(),
        needsReview: z.boolean(),
        raceCard: z.boolean(),
        packed: z.number().int().nonnegative().optional(),
        gearCount: z.number().int().nonnegative().optional(),
        estimateBasis: z.enum(['course', 'plan']).optional(),
        course: z
          .object({ distanceMeters: measurement, ascentMeters: measurement })
          .strict()
          .nullable()
          .optional(),
        finish: z
          .object({ seconds: measurement, lowSeconds: measurement, highSeconds: measurement })
          .strict()
          .optional(),
        firstStation: z
          .object({ name: z.string(), distanceMeters: measurement })
          .strict()
          .optional(),
      })
      .strict()
      .optional(),
    result: z
      .object({
        status: z.enum(['finished', 'dnf', 'dns', 'unknown']),
        timeSeconds: measurement.optional(),
        timeSource: z.enum(['official', 'owner', 'watch', 'manual']).optional(),
        partialDistanceMeters: measurement.optional(),
        snapshot: z.enum(['beforeStart', 'afterStart', 'unknown']).optional(),
        forecastSeconds: measurement.optional(),
        forecastDifferenceSeconds: z.number().optional(),
        watchDifferenceSeconds: z.number().optional(),
        published: resultSummarySchema
          .omit({ watch: true, contextDigest: true, designation: true })
          .optional(),
      })
      .strict()
      .optional(),
    recording: z
      .object({
        source: z.string(),
        durationSeconds: measurement,
        distanceMeters: measurement,
        ascentMeters: measurement,
        paceSecondsPerKm: measurement,
        hasRoute: z.boolean(),
      })
      .strict()
      .optional(),
  })
  .strict();
export type RaceOverviewData = z.infer<typeof raceOverviewSchema>;
