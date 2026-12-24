import {
  coastingWatts,
  type CriticalPowerModel,
  type CyclingPacingPlan,
  type PacingSection,
  type PowerReviewBasis,
  type RacePowerReview,
  type RacePowerSection,
  type RidingVerdict,
} from '@athlete-panel/contracts';
import { fadeFactor, heldPowerBetween, lastKnown } from '../activity-records/public/shared';
import { fadeGridMeters, workCapacityAfter } from './pacing';

/**
 * Which plan the comparison rests on, and what the screen must say about it. A review that
 * froze its plan compares against that; one started before freezing existed, or asked for the
 * what-if, compares against the plan saved now and says so.
 */
export type ReviewBasis = {
  against: PowerReviewBasis;
  frozenAt: string | null;
  planChangedSinceFreeze: boolean;
  snapshotIsLate: boolean;
  withoutSnapshot: boolean;
  /** Whether the forecast behind those targets was read before the start, or null with none. */
  forecastIsPrediction: boolean | null;
};

/**
 * The recording as the store keeps it: watts per sample, whether each sample was recorded
 * at all, and distance when it carries it. An unrecorded sample's watts is the zero the
 * power curve wants; `recorded` is what keeps that zero out of this comparison.
 */
export type RideRecording = {
  sampleSeconds: number;
  watts: readonly number[];
  recorded: readonly boolean[];
  /** Null for a sample the recording gave no position for; never a zero standing in for one. */
  distanceMeters: readonly (number | null)[] | null;
};

/**
 * How a section was ridden against its target range. A descent the plan asks to coast is
 * not a failure to hit a target it never set, so it has its own words — but there are three
 * of them, not one. No reading at all is `unmeasured` whatever the plan asked for: calling
 * a stretch the power meter never covered "coasted, as planned" claims evidence that is not
 * there. A measured near-zero is `coasted`. Measured power on ground with no target is
 * `pedalled`, which is a fact about the ride and not a verdict against it.
 */
export function verdictFor(
  planned: PacingSection['targetWatts'],
  held: number | null,
): { verdict: RidingVerdict; differenceWatts: number } {
  if (held === null) return { verdict: 'unmeasured', differenceWatts: 0 };
  if (!planned)
    return { verdict: held > coastingWatts ? 'pedalled' : 'coasted', differenceWatts: 0 };
  if (held < planned.low)
    return { verdict: 'under', differenceWatts: Number((held - planned.low).toFixed(1)) };
  if (held > planned.high)
    return { verdict: 'over', differenceWatts: Number((held - planned.high).toFixed(1)) };
  return { verdict: 'inside', differenceWatts: 0 };
}

/**
 * The power held on each section of the plan, read from the recording by distance along the
 * course. The recording's own distance is used, not its elapsed time, so a stop or a slower
 * ride still lines up with the right part of the course; a wrong turn does not, and a ride
 * whose distance differs materially from the course says so rather than pretending.
 */
export function heldBySection(plan: CyclingPacingPlan, recording: RideRecording) {
  return new Map(
    plan.sections.map((section) => [
      section.id,
      heldPowerBetween(
        {
          watts: recording.watts as number[],
          recorded: recording.recorded as boolean[],
          distanceMeters: recording.distanceMeters as (number | null)[] | null,
          sampleSeconds: recording.sampleSeconds,
        },
        section.fromMeters,
        section.toMeters,
      ),
    ]),
  );
}

/**
 * The work capacity replayed over the power actually held, **sample by sample in the order
 * they were recorded**, by the same rule the plan uses. Averaging a section first would
 * hide what the ride actually cost: alternating 400 W and coasting can average under
 * critical power and read as a full reserve, while the hard minutes spent it. The average
 * stays for display; the reserve comes from the samples.
 *
 * The fade, though, is read on **the plan's own grid**: once per `fadeGridMeters` of course,
 * at the elapsed time the ride reached that grid line, exactly as `rideCourse` reads it
 * while planning. Re-reading it every sample is finer but it is not the same model, and the
 * two numbers on screen are planned against held: a ride at precisely the planned watts has
 * to come out with the planned reserve, or the difference reported is the difference between
 * two fade schedules rather than anything the rider did.
 *
 * A section with no recorded sample stops the replay: riding through a gap at an assumed
 * power would invent the very thing being checked.
 */
export function replayWorkCapacity(
  plan: CyclingPacingPlan,
  model: CriticalPowerModel,
  recording: RideRecording,
) {
  let left = model.workCapacityJoules;
  let lowest = left;
  let lowestAtSectionId: string | null = null;
  let elapsed = 0;
  let stopped = false;
  let replayed = 0;
  const perSection = new Map<string, number | null>();
  const samplesOf = sampleIndexesBySection(plan, recording);
  for (const section of plan.sections) {
    const indexes = samplesOf.get(section.id) ?? [];
    if (stopped || !indexes.length) {
      stopped = true;
      perSection.set(section.id, null);
      continue;
    }
    // The plan cuts each section at the grid lines *inside* it, so a section boundary starts
    // a block of its own even where it falls between two lines. Carrying the block across
    // the boundary left the replay on the previous section's critical power until the next
    // line, which reads as less spent than the plan said it would cost — so the block, and
    // with it the fade, begins again at every section.
    /** The grid block the fade was last read for: once per block, never per sample. */
    let gridBlock: number | null = null;
    let criticalNow = model.criticalPowerWatts;
    for (const index of indexes) {
      // Present by construction: `sampleIndexesBySection` keeps only placed samples.
      const block = Math.floor((recording.distanceMeters?.[index] ?? 0) / fadeGridMeters);
      if (block !== gridBlock) {
        gridBlock = block;
        criticalNow = model.criticalPowerWatts * fadeFactor(model, elapsed);
      }
      const before = left;
      left = workCapacityAfter(
        model,
        before,
        recording.watts[index]!,
        criticalNow,
        recording.sampleSeconds,
      );
      elapsed += recording.sampleSeconds;
      replayed += 1;
      if (left < lowest) {
        lowest = left;
        lowestAtSectionId = section.id;
      }
    }
    perSection.set(section.id, Math.round(left));
  }
  return {
    perSection,
    // Null, not the full reserve it started with, when nothing was replayed at all. A review
    // whose first section carries no power stops before the first sample, and reporting the
    // starting reserve there reads as a ride that spent nothing — the most flattering
    // possible answer, from no evidence whatever.
    lowestJoules: replayed ? Math.round(lowest) : null,
    lowestAtSectionId,
    samplesReplayed: replayed,
    completeToTheFinish: !stopped,
  };
}

/**
 * Which recorded samples fall inside each section of the plan, by distance along the
 * course. One pass over the recording, in the order it was recorded.
 */
export function sampleIndexesBySection(plan: CyclingPacingPlan, recording: RideRecording) {
  const bySection = new Map<string, number[]>(plan.sections.map((section) => [section.id, []]));
  if (!recording.distanceMeters) return bySection;
  for (const [index, meters] of recording.distanceMeters.entries()) {
    // A sample with no position cannot be placed on the course. Read as the start line it
    // handed its watts and its seconds to the opening section, out of the order it was
    // ridden in, which is exactly what the replay below must not do.
    if (meters === null) continue;
    const section = plan.sections.find(
      (candidate) => meters >= candidate.fromMeters && meters < candidate.toMeters,
    );
    // An unrecorded sample is not a sample: it carries the zero the curve wants, and
    // replaying it would recover a reserve the rider never got back.
    if (section && recording.watts[index] !== undefined && recording.recorded[index] !== false)
      bySection.get(section.id)!.push(index);
  }
  return bySection;
}

/** Where the plan itself expected the work capacity to reach its lowest. */
export const plannedLowestSectionId = (plan: CyclingPacingPlan) =>
  plan.sections.reduce<PacingSection | null>(
    (lowest, section) =>
      !lowest || section.lowestWorkCapacityJoules < lowest.lowestWorkCapacityJoules
        ? section
        : lowest,
    null,
  )?.id ?? null;

const shareWords = (count: number, total: number) =>
  `${count} of ${total} section${total === 1 ? '' : 's'}`;

/** What the comparison rests on, said next to the figures rather than implied. */
export function reviewExplanations({
  plan,
  sections,
  recording,
  replay,
  courseMeters,
  planIncludesWeather = false,
  basis,
}: {
  plan: CyclingPacingPlan;
  sections: readonly RacePowerSection[];
  recording: RideRecording;
  replay: ReturnType<typeof replayWorkCapacity> | null;
  courseMeters: number;
  planIncludesWeather?: boolean;
  basis: ReviewBasis;
}) {
  const aligned = sections.filter((section) => section.heldWatts !== null).length;
  // The last sample may be a dropout, so this is the last position the recording did read.
  const rideMeters = recording.distanceMeters ? lastKnown(recording.distanceMeters) : null;
  const lines = [
    `Sections are matched to the recording by distance along the course, not by elapsed time, so a stop or a slower ride still lines up with the right part of the course. A wrong turn or a restarted recording shifts everything after it.`,
    `${shareWords(aligned, sections.length)} carry recorded power; the rest are left blank rather than filled in.`,
    ...basisLines(basis),
  ];
  if (rideMeters !== null && courseMeters > 0) {
    const difference = Math.abs(rideMeters - courseMeters) / courseMeters;
    if (difference > 0.05)
      lines.push(
        `The recording covers ${(rideMeters / 1000).toFixed(1)} km against the course's ${(courseMeters / 1000).toFixed(1)} km, a difference of ${Math.round(difference * 100)}%. Treat the section-by-section match as approximate.`,
      );
  }
  if (replay && !replay.completeToTheFinish)
    lines.push(
      `The work capacity replay stops at the first section with no recorded power: riding through a gap would need an assumed power, which is the very thing being checked.`,
    );
  lines.push(
    `The reserve is replayed sample by sample in the order they were recorded, not from each section's average, because averaging hides what the hard minutes cost. The column shows the reserve left at the end of each section.`,
  );
  lines.push(
    `The replay uses the same critical power, work capacity, fade and recovery rule as the plan (${Math.round(plan.model.criticalPowerWatts)} W, ${(plan.model.workCapacityJoules / 1000).toFixed(1)} kJ). It is a model of what the effort cost, not a measurement of it.`,
  );
  if (planIncludesWeather)
    lines.push(
      basis.against === 'frozen'
        ? `The plan compared here carries the forecast those targets were solved with, frozen with the plan.${
            basis.forecastIsPrediction === false
              ? ' That forecast was read after the start, so it describes weather already met rather than a prediction of the race.'
              : ''
          }`
        : `The plan compared here carries the forecast read for this race, so it is the same plan the Pacing tab shows.`,
    );
  return lines;
}

/**
 * What the comparison is being made against, said first and in plain words. A review that
 * rewrites itself when a setting changes is worse than one that admits which plan it holds.
 */
function basisLines(basis: ReviewBasis): string[] {
  if (basis.against === 'current')
    return [
      basis.withoutSnapshot
        ? `This review froze no pacing plan — it was started before plans were frozen — so the comparison is against the plan saved now. Changing the setup, the objective, the course or the forecast changes what this says was planned.`
        : `This is a what-if, not the record: it compares the ride against the plan saved now, not the plan this review froze. Switch back to the frozen plan for what the review actually holds.`,
    ];
  const frozen = basis.frozenAt
    ? ` Frozen ${new Date(basis.frozenAt).toISOString().slice(0, 16).replace('T', ' ')} UTC.`
    : '';
  const lines = [
    `The plan compared here is the one this review froze when it was started, not the plan saved now: editing the setup, the objective, the course or the forecast afterwards cannot change what this says was planned.${frozen}`,
  ];
  if (basis.snapshotIsLate)
    lines.push(
      `This review was started more than two days after the race, so the plan it froze may already have been edited by then. The freeze holds the comparison still from here on; it does not prove this is the plan the race was ridden on.`,
    );
  if (basis.planChangedSinceFreeze)
    lines.push(
      `The pacing plan saved now differs from the frozen one. This comparison keeps the frozen plan; read it against the plan saved now as a what-if to see the difference.`,
    );
  return lines;
}

/** The whole comparison, from a saved plan and one recording. */
export function powerReviewFrom({
  race,
  activity,
  plan,
  recording,
  courseMeters,
  planIncludesWeather = false,
  basis,
}: {
  race: RacePowerReview['race'];
  activity: RacePowerReview['activity'];
  plan: CyclingPacingPlan;
  recording: RideRecording;
  courseMeters: number;
  /** True when the plan being compared carries the forecast read for this race. */
  planIncludesWeather?: boolean;
  /** Which plan this is, and what the screen must say about it. */
  basis: ReviewBasis;
}): RacePowerReview {
  const held = heldBySection(plan, recording);
  const replay = replayWorkCapacity(plan, plan.model, recording);
  const sections: RacePowerSection[] = plan.sections.map((section) => {
    const entry = held.get(section.id) ?? null;
    const { verdict, differenceWatts } = verdictFor(section.targetWatts, entry?.watts ?? null);
    return {
      sectionId: section.id,
      index: section.index,
      fromMeters: section.fromMeters,
      toMeters: section.toMeters,
      plannedWatts: section.targetWatts,
      heldWatts: entry?.watts ?? null,
      heldSeconds: entry?.seconds ?? null,
      plannedSeconds: section.seconds,
      verdict,
      differenceWatts,
      workCapacityLeftJoules: replay.perSection.get(section.id) ?? null,
    };
  });
  const measured = sections.filter((section) => section.heldWatts !== null);
  const heldSeconds = measured.reduce((total, section) => total + (section.heldSeconds ?? 0), 0);
  const heldAverageWatts = measured.length
    ? Number(
        (
          measured.reduce(
            (total, section) => total + section.heldWatts! * (section.heldSeconds ?? 0),
            0,
          ) / Math.max(1, heldSeconds)
        ).toFixed(1),
      )
    : null;
  return {
    race,
    activity,
    sections,
    plannedSeconds: plan.seconds,
    heldSeconds: measured.length ? heldSeconds : null,
    plannedAverageWatts: plan.averageWatts,
    heldAverageWatts,
    model: plan.model,
    plannedLowestWorkCapacityJoules: plan.lowestWorkCapacityJoules,
    // Gated on the replay having actually run, not on a section carrying an average: the
    // two differ exactly when the first section has no power and a later one does.
    heldLowestWorkCapacityJoules: replay.samplesReplayed ? replay.lowestJoules : null,
    plannedLowestAtSectionId: plannedLowestSectionId(plan),
    heldLowestAtSectionId: replay.lowestAtSectionId,
    sectionsAligned: measured.length,
    comparedAgainst: basis.against,
    frozenAt: basis.frozenAt,
    planChangedSinceFreeze: basis.planChangedSinceFreeze,
    snapshotIsLate: basis.snapshotIsLate,
    withoutSnapshot: basis.withoutSnapshot,
    reasons: [],
    explanations: reviewExplanations({
      plan,
      sections,
      recording,
      replay,
      courseMeters,
      planIncludesWeather,
      basis,
    }),
  };
}
