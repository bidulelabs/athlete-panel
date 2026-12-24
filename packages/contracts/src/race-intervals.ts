import { z } from 'zod';

// Changes to the analysis algorithm invalidate all older selection links.
export const analysisVersion = 1 as const;
export const recordingStampSchema = z
  .object({
    version: z.literal(analysisVersion),
    recordingRevision: z.int().positive(),
    key: z.string().regex(/^[a-f0-9]{64}$/),
  })
  .strict();
export type RecordingStamp = z.infer<typeof recordingStampSchema>;
export const intervalSchema = z
  .object({
    axis: z.enum(['seconds', 'meters']),
    from: z.number().nonnegative(),
    to: z.number().positive(),
  })
  .strict()
  .refine((i) => i.from < i.to, 'The end must follow the start.');
export type RaceInterval = z.infer<typeof intervalSchema>;
export const intervalEvidenceSchema = z
  .object({ stamp: recordingStampSchema, interval: intervalSchema })
  .strict();
export type IntervalEvidence = z.infer<typeof intervalEvidenceSchema>;
export const raceIntervalsQuerySchema = z
  .object({
    raceId: z.uuid(),
    stamp: recordingStampSchema,
    intervals: z.array(intervalSchema).min(1).max(4),
    includeSensors: z.boolean().optional(),
  })
  .strict();
const amount = z.number().nonnegative();
const sensor = z.object({ mean: amount.nullable(), coveredSeconds: amount }).strict();
export const intervalStatsSchema = z
  .object({
    elapsedSeconds: amount,
    movingSeconds: amount.nullable(),
    stoppedSeconds: amount.nullable(),
    recordedPauseSeconds: amount.nullable(),
    detectedPauseSeconds: amount.nullable(),
    excludedSeconds: amount,
    gaps: z.int().nonnegative(),
    distanceMeters: amount.nullable(),
    ascentMeters: amount.nullable(),
    descentMeters: amount.nullable(),
    elevationCoverageSeconds: amount,
    paceSecondsPerKm: amount.nullable(),
    sensors: z.object({ heartRateBpm: sensor, cadenceCyclesPerMinute: sensor }).strict().optional(),
  })
  .strict();
export type IntervalStats = z.infer<typeof intervalStatsSchema>;
export const raceIntervalsResultSchema = z
  .object({
    raceId: z.uuid(),
    stamp: recordingStampSchema,
    partialDistance: z.boolean(),
    sections: z
      .array(
        z
          .object({
            interval: intervalSchema,
            stats: intervalStatsSchema,
            ownerPath: z.string().max(512),
          })
          .strict(),
      )
      .min(1)
      .max(4),
  })
  .strict();
export type RaceIntervalsResult = z.infer<typeof raceIntervalsResultSchema>;

export function intervalPath(raceId: string, { stamp, interval }: IntervalEvidence) {
  const params = new URLSearchParams({
    race: raceId,
    tab: 'analysis',
    version: String(stamp.version),
    revision: String(stamp.recordingRevision),
    recording: stamp.key,
    axis: interval.axis,
    from: String(interval.from),
    to: String(interval.to),
  });
  return '/races?' + params.toString();
}
export function intervalLabel({ interval, stamp }: IntervalEvidence) {
  return (
    [interval.from, interval.to].map((value) => Number(value.toFixed(3))).join('–') +
    (interval.axis === 'meters' ? ' m' : ' s') +
    ' · recording revision ' +
    stamp.recordingRevision
  );
}
export function sameRecording(a: RecordingStamp | undefined, b: RecordingStamp) {
  return a?.key === b.key && a.recordingRevision === b.recordingRevision && a.version === b.version;
}
