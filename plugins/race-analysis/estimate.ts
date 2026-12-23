import type {
  CourseEstimate,
  CourseSection,
  CyclingPacing,
  CyclingPacingPlan,
  ReferenceEffort,
  TrackAnalysis,
} from '@athlete-panel/contracts';

export type CourseTrack = Omit<TrackAnalysis, 'sections'> & { sections: CourseSection[] };

type Evidence = Pick<
  ReferenceEffort,
  'distanceMeters' | 'ascentMeters' | 'durationSeconds' | 'terrain' | 'hasGaps'
>;
export type ReferenceFacts = Omit<ReferenceEffort, 'predictedSeconds'>;
type Model = { pace: number; climb: number; fatigue: number; limitedClimbing: boolean };
const terrainFactor = (level: number) => 1 + (level - 1) * 0.035;
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const totalTime = (base: number, fatigue: number) => base + (fatigue * base * base) / 7200;
export function referenceTimeProblem(
  distanceMeters: number,
  seconds: number | null,
): string | null {
  return seconds !== null && seconds / (distanceMeters / 1000) < 120
    ? 'Moving time implies faster than 2:00/km. Check the time in minutes and use a comparable running or hiking effort.'
    : null;
}
function baseTime(seconds: number, fatigue: number) {
  return fatigue === 0
    ? seconds
    : (2 * seconds) / (1 + Math.sqrt(1 + (4 * fatigue * seconds) / 7200));
}
export function usableReference(ref: Evidence): boolean {
  return (
    ref.durationSeconds !== null &&
    ref.ascentMeters !== null &&
    !referenceTimeProblem(ref.distanceMeters, ref.durationSeconds) &&
    !ref.hasGaps &&
    ref.distanceMeters >= 100
  );
}
function predict(ref: Pick<Evidence, 'distanceMeters' | 'ascentMeters' | 'terrain'>, model: Model) {
  return totalTime(
    ((ref.distanceMeters / 1000) * model.pace + ((ref.ascentMeters ?? 0) / 100) * model.climb) *
      terrainFactor(ref.terrain),
    model.fatigue,
  );
}
/** Small bounded two-coefficient regression; the slowdown grid avoids an unstable three-way fit. */
function fit(refs: Evidence[]): Model {
  const ratios = refs.map((r) => r.ascentMeters! / r.distanceMeters);
  const limitedClimbing = Math.max(...ratios) - Math.min(...ratios) < 0.015;
  let best: Model = { pace: 360, climb: 60, fatigue: 0, limitedClimbing },
    bestLoss = Infinity;
  for (const fatigue of [0, 0.02, 0.04, 0.06]) {
    let xx = 0,
      xz = 0,
      zz = 0,
      xy = 0,
      zy = 0;
    for (const ref of refs) {
      const x = ref.distanceMeters / 1000,
        z = ref.ascentMeters! / 100;
      const y = baseTime(ref.durationSeconds!, fatigue) / terrainFactor(ref.terrain);
      // Cap short-effort influence while keeping long races from overwhelming shorter evidence.
      const weight = 1 / Math.max(1, ref.durationSeconds! / 3600) ** 2;
      xx += weight * x * x;
      xz += weight * x * z;
      zz += weight * z * z;
      xy += weight * x * y;
      zy += weight * z * y;
    }
    const ridge = Math.max(0.01, xx * 0.002);
    const det = (xx + ridge) * (zz + ridge) - xz * xz;
    const climb = limitedClimbing
      ? 60
      : clamp(((zy + ridge * 60) * (xx + ridge) - xz * (xy + ridge * 360)) / det, 0, 300);
    const pace = clamp((xy - xz * climb) / xx, 120, 1800);
    const model = { pace, climb, fatigue, limitedClimbing };
    const loss =
      refs.reduce(
        (sum, r) =>
          sum +
          ((predict(r, model) - r.durationSeconds!) / Math.max(3600, r.durationSeconds!)) ** 2,
        0,
      ) +
      fatigue * 0.01;
    if (loss < bestLoss) {
      best = model;
      bestLoss = loss;
    }
  }
  return best;
}
function sectionTimes(
  track: CourseTrack,
  terrain: number,
  overrides: Record<string, number>,
  model: Model,
) {
  let baseSoFar = 0;
  return track.sections.map((section) => {
    const previous = totalTime(baseSoFar, model.fatigue);
    baseSoFar +=
      (((section.toMeters - section.fromMeters) / 1000) * model.pace +
        ((section.ascentMeters ?? 0) / 100) * model.climb) *
      terrainFactor(overrides[section.id] ?? terrain);
    return totalTime(baseSoFar, model.fatigue) - previous;
  });
}
export function estimateCourse(
  track: CourseTrack | null,
  terrain: number,
  sectionTerrain: Record<string, number>,
  references: ReferenceFacts[],
): { estimate: CourseEstimate | null; estimateReasons: string[]; references: ReferenceEffort[] } {
  const evidence = references.filter(usableReference);
  const compared = references.map((ref) => {
    const others = evidence.filter((r) => r.id !== ref.id);
    const predicted = usableReference(ref) && others.length >= 3 ? predict(ref, fit(others)) : null;
    return {
      ...ref,
      predictedSeconds: predicted !== null && predicted <= 30 * 86400 ? predicted : null,
    };
  });
  const reasons: string[] = [];
  if (!track) reasons.push('Upload a GPX course to see its distance, profile and estimate.');
  else {
    if (track.elevationCoverage < 1)
      reasons.push('A complete elevation profile is needed to estimate the climbing time.');
    if (track.hasGaps)
      reasons.push(
        'Use a continuous track without large GPS jumps before estimating a finish time.',
      );
  }
  if (evidence.length < 3)
    reasons.push(
      `Add ${3 - evidence.length} more usable past ${3 - evidence.length === 1 ? 'effort' : 'efforts'} with elevation and a moving time for a personal estimate. Choose running or hiking efforts on comparable terrain.`,
    );
  if (reasons.length || !track)
    return { estimate: null, estimateReasons: reasons, references: compared };
  const model = fit(evidence);
  const sectionSeconds = sectionTimes(track, terrain, sectionTerrain, model);
  const seconds = sectionSeconds.reduce((a, b) => a + b, 0);
  if (seconds > 20 * 86400)
    return {
      estimate: null,
      estimateReasons: [
        'This course is beyond the supported prediction range. Use shorter, comparable efforts.',
      ],
      references: compared,
    };
  const errors = compared
    .filter((r) => r.predictedSeconds !== null)
    .map((r) => Math.abs(r.predictedSeconds! - r.durationSeconds!) / r.durationSeconds!);
  const outside = (value: number, samples: number[]) =>
    value > Math.max(...samples) * 1.25 || value < Math.min(...samples) * 0.75;
  const extrapolation = [
    outside(
      track.distanceMeters,
      evidence.map((r) => r.distanceMeters),
    )
      ? 'distance'
      : null,
    outside(
      track.ascentMeters! / track.distanceMeters,
      evidence.map((r) => r.ascentMeters! / r.distanceMeters),
    )
      ? 'climbing per kilometre'
      : null,
    outside(
      seconds,
      evidence.map((r) => r.durationSeconds!),
    )
      ? 'moving time'
      : null,
  ].filter((reason): reason is string => reason !== null);
  const margin = clamp(
    Math.max(0.15, ...errors) +
      (evidence.length < 4 ? 0.1 : 0) +
      (extrapolation.length ? 0.1 : 0) +
      (model.limitedClimbing ? 0.05 : 0),
    0.15,
    0.5,
  );
  const harder = sectionTimes(
    track,
    Math.min(5, terrain + 1),
    Object.fromEntries(
      Object.entries(sectionTerrain).map(([key, level]) => [key, Math.min(5, level + 1)]),
    ),
    model,
  ).reduce((a, b) => a + b, 0);
  const explanations = [
    `Based on ${evidence.length} usable efforts. This is a planning range, not a calibrated confidence interval or a guaranteed finish.`,
    'Reference times are moving time: stretches slower than about 1 km/h that climb or descend less than 180 m an hour count as pauses and are left out. A time you entered yourself is used as entered.',
    'Terrain adds an illustrative 3.5% of base time per level. It is an editable difficulty assumption, not a measured surface classification.',
    'Distance is measured along the track. Elevation is resampled every 25 m and median-smoothed over five points; display simplification does not change the totals.',
  ];
  if (model.limitedClimbing)
    explanations.push(
      'These efforts have similar climbing per kilometre, so they cannot isolate climbing cost. A provisional 60 seconds per 100 m is used and the range is wider. Add more varied efforts.',
    );
  if (extrapolation.length)
    explanations.push(
      `This course is outside the reference range for ${extrapolation.join(', ')}, so the uncertainty range is wider.`,
    );
  if (evidence.length < 4)
    explanations.push(
      'Three efforts provide only a starting estimate. Add a fourth for independent predicted-versus-actual checks.',
    );
  return {
    estimate: {
      source: 'past-efforts' as const,
      seconds,
      lowSeconds: seconds * (1 - margin),
      highSeconds: seconds * (1 + margin),
      paceSecondsPerKm: model.pace,
      climbSecondsPer100m: model.climb,
      fatiguePerHour: model.fatigue,
      referenceCount: evidence.length,
      harderTerrainSeconds: track.sections.some(
        (section) => (sectionTerrain[section.id] ?? terrain) < 5,
      )
        ? Math.max(0, harder - seconds)
        : null,
      sectionSeconds,
      explanations,
    },
    estimateReasons: [],
    references: compared,
  };
}

/**
 * The finish time of a cycling race, taken from its pacing plan.
 *
 * A cycling race has no usable past efforts to fit — `referenceTimeProblem` rejects a
 * reference above 30 km/h, which no cyclist can satisfy — so every tab outside Pacing had no
 * finish time at all, and the Course tab asked for running or hiking efforts. Nutrition was
 * scheduled over no duration and the cutoff margins had nothing to compare against, while
 * Pacing next door held a finish to the minute. One number, from the plan, fixes both.
 *
 * `climbSecondsPer100m` and `fatiguePerHour` are null rather than zero: the watts model fits
 * neither, and a zero would be displayed as a measurement of zero.
 */
export function estimateFromPlan(
  plan: CyclingPacingPlan | null,
  track: Pick<CourseTrack, 'distanceMeters'> | null,
): CourseEstimate | null {
  if (!plan || !track || track.distanceMeters <= 0 || plan.seconds <= 0) return null;
  return {
    source: 'pacing-plan',
    seconds: plan.seconds,
    lowSeconds: plan.lowSeconds,
    highSeconds: plan.highSeconds,
    paceSecondsPerKm: plan.seconds / (track.distanceMeters / 1000),
    climbSecondsPer100m: null,
    fatiguePerHour: null,
    referenceCount: 0,
    harderTerrainSeconds: null,
    sectionSeconds: plan.sections.map((section): number => section.seconds),
    explanations: plan.explanations,
  };
}

/**
 * The plan to show against a course at this revision, or null where it was solved for one
 * the course has since moved past.
 *
 * Course and Pacing share a single revision on the course row, and a save on either bumps
 * it. A plan held over from before such a save states power targets and a finish time for
 * ground the athlete has replaced, and nothing on the screen would say so. Withholding it is
 * what makes "one finish time" true rather than "whichever of the two loaded last".
 */
export function planForRevision(
  pacing: CyclingPacing | null | undefined,
  revision: number,
): CyclingPacingPlan | null {
  if (!pacing || pacing.revision !== revision) return null;
  return pacing.plan;
}

/**
 * The analysis as a cycling race's own readers should see it.
 *
 * A cycling race is planned in watts, so the stored analysis carries no estimate at all and
 * reasons that ask for running or hiking efforts — a reference above 30 km/h is refused, so
 * no cyclist can ever supply one. Overview, Scenarios, Race day and Review all read the
 * finish and its reasons off the analysis, which left a cycling race either silent about its
 * arrival outside Pacing or contradicting it. They read this instead, so there is one answer
 * for one race. Written once because it is needed both for the loaded analysis and for the
 * one a reload answers with, and two copies of it drifted apart once already.
 */
export function analysisWithPacingEstimate<
  T extends {
    revision: number;
    estimate: CourseEstimate | null;
    estimateReasons: string[];
    course: { analysis: Pick<TrackAnalysis, 'distanceMeters'> } | null;
  },
>(analysis: T, pacing: CyclingPacing | null | undefined): T {
  return {
    ...analysis,
    estimate: estimateFromPlan(
      planForRevision(pacing, analysis.revision),
      analysis.course?.analysis ?? null,
    ),
    estimateReasons: pacing?.reasons ?? [],
  };
}
