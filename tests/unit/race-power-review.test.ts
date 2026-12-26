import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  coastingWatts,
  defaultBikeSetup,
  ridingVerdictLabels,
  type CyclingPacingPlan,
  type RacePowerReview,
} from '@athlete-panel/contracts';
import {
  heldBySection,
  plannedLowestSectionId,
  powerReviewFrom,
  replayWorkCapacity,
  reviewExplanations,
  verdictFor,
  type RideRecording,
} from '../../plugins/race-analysis/power-review';
import { fadeGridMeters, planCourse, workCapacityAfter } from '../../plugins/race-analysis/pacing';
import { fadeFactor } from '../../plugins/activity-records/public/shared';
import { planChangedSince, snapshotCameLate } from '../../plugins/race-analysis/review-pacing';
import { PowerReviewPanel, powerReviewReader } from '../../plugins/race-analysis/power-review-view';
import { pacingTrack, powerProfileFixture, sectionIdFor } from '../fixtures/power';

/** What a review that froze its plan and has not been edited since says about itself. */
const frozenBasis = {
  against: 'frozen',
  frozenAt: '2027-07-11T18:00:00.000Z',
  planChangedSinceFreeze: false,
  snapshotIsLate: false,
  withoutSnapshot: false,
  forecastIsPrediction: null,
} as const;

const course = () =>
  pacingTrack([
    { lengthMeters: 6000, ascentMeters: 450 },
    { lengthMeters: 5000, descentMeters: 430 },
    { lengthMeters: 8000, ascentMeters: 70, descentMeters: 70 },
    { lengthMeters: 6000, ascentMeters: 380 },
  ]);

/** The saved plan these tests compare a ride with. */
function plan(): CyclingPacingPlan {
  const { plan: value, reasons } = planCourse({
    track: course(),
    terrain: 2,
    sectionTerrain: {},
    setup: defaultBikeSetup,
    objective: 'recommended',
    arriveBySeconds: null,
    evidence: {
      profile: powerProfileFixture({ criticalPowerWatts: 260, workCapacityJoules: 20000 }),
      holdOut: { ridesReplayed: 4, medianErrorShare: 0.05 },
      // No recorded descending, so the plan descends at the stated assumption. These tests
      // are about the power axis of the review, not about how fast this rider descends.
      descent: { bands: [], ridesMeasured: 0 },
    },
  });
  expect(reasons).toEqual([]);
  return value!;
}

/**
 * A recording over the whole course at one power, with its distance, as the store keeps it
 * once a recording with distance has been normalized.
 */
function recording(
  watts: number | ((meters: number) => number),
  {
    meters = 25000,
    sampleSeconds = 1,
    samples = 3000,
    /** Where the power meter read nothing, by distance along the course. */
    unrecordedBetween = null as { fromMeters: number; toMeters: number } | null,
    /**
     * Where the recording lost its position, by the distance those samples were really
     * ridden at. The watts keep coming; it is the distance that goes missing.
     */
    unplacedBetween = null as { fromMeters: number; toMeters: number } | null,
  } = {},
): RideRecording {
  const wattsAt = typeof watts === 'number' ? () => watts : watts;
  const metersAt = (index: number) => (index / samples) * meters;
  const recorded = Array.from(
    { length: samples },
    (_, index) =>
      !unrecordedBetween ||
      metersAt(index) < unrecordedBetween.fromMeters ||
      metersAt(index) >= unrecordedBetween.toMeters,
  );
  return {
    sampleSeconds,
    // An unrecorded sample carries the zero the power curve wants, which is exactly the
    // value the comparison must not read as coasting.
    watts: Array.from({ length: samples }, (_, index) =>
      recorded[index] ? Math.round(wattsAt(metersAt(index))) : 0,
    ),
    recorded,
    distanceMeters: Array.from({ length: samples }, (_, index) => {
      const meters = metersAt(index);
      if (
        unplacedBetween &&
        meters >= unplacedBetween.fromMeters &&
        meters < unplacedBetween.toMeters
      )
        return null;
      return meters;
    }),
  };
}

describe('how a section was ridden', () => {
  it('is inside, under or over the range, and says by how many watts', () => {
    const range = { low: 200, high: 230 };
    expect(verdictFor(range, 215)).toEqual({ verdict: 'inside', differenceWatts: 0 });
    expect(verdictFor(range, 180)).toEqual({ verdict: 'under', differenceWatts: -20 });
    expect(verdictFor(range, 260)).toEqual({ verdict: 'over', differenceWatts: 30 });
  });

  it('tells coasting, pedalling and no reading apart where the plan set no target', () => {
    // Three different things, and the screen says which: a measured near-zero, measured power
    // on ground with no target, and no reading at all. Calling the last of them "coasted, as
    // planned" claims evidence that is not there.
    expect(verdictFor(null, 0).verdict).toBe('coasted');
    expect(verdictFor(null, coastingWatts).verdict).toBe('coasted');
    expect(verdictFor(null, 120).verdict).toBe('pedalled');
    expect(verdictFor(null, null).verdict).toBe('unmeasured');
    expect(verdictFor({ low: 200, high: 230 }, null).verdict).toBe('unmeasured');
    // None of the three is reported as a gap against a target that was never set.
    for (const held of [0, 120, null]) expect(verdictFor(null, held).differenceWatts).toBe(0);
  });

  it('is left unmeasured where the recording has no sample, never zero', () => {
    expect(verdictFor({ low: 200, high: 230 }, null)).toEqual({
      verdict: 'unmeasured',
      differenceWatts: 0,
    });
    expect(ridingVerdictLabels.unmeasured).toBe('No power recorded here');
  });
});

describe('reading the power held on each section', () => {
  it('places samples by distance along the course, not by elapsed time', () => {
    const saved = plan();
    // 300 W on the first climb, 150 W after it: the match must follow the distance.
    const held = heldBySection(
      saved,
      recording((meters) => (meters < 6000 ? 300 : 150)),
    );
    expect(held.get(sectionIdFor(0))!.watts).toBeCloseTo(300, 0);
    expect(held.get(sectionIdFor(2))!.watts).toBeCloseTo(150, 0);
  });

  it('reads nothing where the recording carries no distance', () => {
    const saved = plan();
    const held = heldBySection(saved, { ...recording(250), distanceMeters: null });
    for (const section of saved.sections) expect(held.get(section.id)).toBeNull();
  });

  it('reads nothing past the end of a recording that stops early', () => {
    const saved = plan();
    const held = heldBySection(saved, recording(250, { meters: 9000 }));
    expect(held.get(sectionIdFor(0))).not.toBeNull();
    expect(held.get(sectionIdFor(3))).toBeNull();
  });

  it('leaves a stretch the positions dropped out of off the opening section', () => {
    const saved = plan();
    // 500 W over the stretch the recording lost its position for, 200 W everywhere else.
    // Those samples sit nowhere on the course: read as the start line they would drag the
    // opening section's average up and lend it seconds it was never ridden for.
    const held = heldBySection(
      saved,
      recording((meters) => (meters >= 12000 && meters < 14000 ? 500 : 200), {
        unplacedBetween: { fromMeters: 12000, toMeters: 14000 },
      }),
    );
    expect(held.get(sectionIdFor(0))).toEqual({ watts: 200, seconds: 720 });
    // The stretch belongs to the third section by distance, and it is missing from that one
    // too: an unplaced sample is read nowhere, not somewhere else.
    expect(held.get(sectionIdFor(2))!.watts).toBe(200);
  });
});

describe('replaying the work capacity over the power actually held', () => {
  it('spends it above critical power and recovers it below', () => {
    const saved = plan();
    const model = saved.model;
    const hard = replayWorkCapacity(saved, model, recording(400));
    const easy = replayWorkCapacity(saved, model, recording(150));
    expect(hard.lowestJoules).toBeLessThan(easy.lowestJoules!);
    expect(easy.lowestJoules).toBeGreaterThan(model.workCapacityJoules * 0.9);
    expect(hard.lowestAtSectionId).not.toBeNull();
  });

  it('stops at the first section with no recorded power rather than assuming one', () => {
    const saved = plan();
    const replay = replayWorkCapacity(saved, saved.model, recording(300, { meters: 9000 }));
    expect(replay.completeToTheFinish).toBe(false);
    expect(replay.perSection.get(sectionIdFor(0))).toBeTypeOf('number');
    expect(replay.perSection.get(sectionIdFor(3))).toBeNull();
  });

  it('uses the same rule as the plan, so a ride at the plan’s own power matches it', () => {
    const saved = plan();
    // Each section ridden at the middle of its own target range, which is what the plan
    // asked for, so the replay must stay inside the reserve the plan expected to keep.
    const ridden = recording((meters) => {
      const section = saved.sections.find(
        (candidate) => meters >= candidate.fromMeters && meters < candidate.toMeters,
      );
      return section?.targetWatts ? (section.targetWatts.low + section.targetWatts.high) / 2 : 0;
    });
    const replay = replayWorkCapacity(saved, saved.model, ridden);
    expect(replay.lowestJoules).toBeGreaterThanOrEqual(saved.lowestWorkCapacityJoules * 0.75);
  });

  /**
   * A single 60 km section, which is the case the per-sample fade got wrong: inside one
   * section the fade matters, and the plan reads it once per `fadeGridMeters` of course.
   * The rider here holds exactly the critical power the plan reads at each grid line, so
   * nothing should be spent at all. Read the fade per sample instead and the model's own
   * critical power falls away between grid lines while the rider holds the figure the plan
   * published, so the reserve bleeds on a ride that did exactly what it was told.
   */
  it('reads the fade on the plan’s own grid, so a long section at the plan’s own power spends nothing', () => {
    const long = pacingTrack([{ lengthMeters: 60000 }]);
    const { plan: saved } = planCourse({
      track: long,
      terrain: 2,
      sectionTerrain: {},
      setup: defaultBikeSetup,
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: {
        // A fade measured rather than assumed, and a long enough ride behind it that the
        // durability cap does not take over the test.
        profile: powerProfileFixture({ criticalPowerWatts: 260, workCapacityJoules: 20000 }),
        holdOut: { ridesReplayed: 4, medianErrorShare: 0.05 },
        descent: { bands: [], ridesMeasured: 0 },
      },
    });
    const section = saved!.sections[0]!;
    expect(section.toMeters - section.fromMeters).toBeGreaterThan(fadeGridMeters * 4);
    const model = saved!.model;
    // The samples carry their own distance, which is what places them on the grid.
    const ridden = recording(0, { meters: section.toMeters, samples: 4000 });
    const seconds = ridden.sampleSeconds;
    const atGrid: number[] = [];
    const held = ridden.watts.map((_, index) => {
      const block = Math.floor(ridden.distanceMeters![index]! / fadeGridMeters);
      atGrid[block] ??= model.criticalPowerWatts * fadeFactor(model, index * seconds);
      return atGrid[block]!;
    });
    const replay = replayWorkCapacity(saved!, model, { ...ridden, watts: held });
    // Held exactly at critical power on every grid block: nothing above it, so nothing spent.
    expect(replay.lowestJoules).toBe(model.workCapacityJoules);
  });

  it('reads the fade again where a section starts between two grid lines', () => {
    // A boundary at 42 km: off the 5 km grid, and reached after the first hour, where the
    // fade starts. The plan cuts each section at the lines inside it, so the boundary opens
    // a block of its own; a replay that carried the block across it would stay on the
    // previous section's higher critical power until 45 km, and report less spent than the
    // plan says that ground costs.
    const track = pacingTrack([{ lengthMeters: 42000 }, { lengthMeters: 18000 }]);
    const { plan: saved } = planCourse({
      track,
      terrain: 2,
      sectionTerrain: {},
      setup: defaultBikeSetup,
      objective: 'recommended',
      arriveBySeconds: null,
      evidence: {
        // A loud fade, so the two readings of it are far apart in joules rather than
        // separated by rounding.
        profile: powerProfileFixture({
          criticalPowerWatts: 260,
          workCapacityJoules: 20000,
          fadePerHour: 0.3,
        }),
        holdOut: { ridesReplayed: 4, medianErrorShare: 0.05 },
        descent: { bands: [], ridesMeasured: 0 },
      },
    });
    const sections = saved!.sections;
    expect(sections.length).toBeGreaterThan(1);
    const boundary = sections[1]!.fromMeters;
    expect(boundary % fadeGridMeters).not.toBe(0);
    const model = saved!.model;
    // Ridden above critical power throughout, so the reserve genuinely drains and the two
    // ways of reading the fade cannot both give the same answer.
    const ridden = recording(330, { meters: sections.at(-1)!.toMeters, samples: 6000 });
    const replay = replayWorkCapacity(saved!, model, ridden);

    /** The same replay, reading the fade on `resetAtBoundary` or not. */
    const reserveLeft = (resetAtBoundary: boolean) => {
      let left = model.workCapacityJoules;
      let elapsed = 0;
      let block: number | null = null;
      let critical = model.criticalPowerWatts * fadeFactor(model, 0);
      for (const section of sections) {
        if (resetAtBoundary) block = null;
        for (const [index, meters] of ridden.distanceMeters!.entries()) {
          if (meters === null || meters < section.fromMeters || meters >= section.toMeters)
            continue;
          const now = Math.floor(meters / fadeGridMeters);
          if (now !== block) {
            block = now;
            critical = model.criticalPowerWatts * fadeFactor(model, elapsed);
          }
          left = workCapacityAfter(
            model,
            left,
            ridden.watts[index]!,
            critical,
            ridden.sampleSeconds,
          );
          elapsed += ridden.sampleSeconds;
        }
      }
      return Math.round(left);
    };

    expect(replay.perSection.get(sections.at(-1)!.id)).toBe(reserveLeft(true));
    // And the reading the plan does not do gives a different answer, so this test would fail
    // on a replay that carried the block across the boundary.
    expect(reserveLeft(false)).not.toBe(reserveLeft(true));
  });

  it('reports no lowest reserve at all when the replay never ran', () => {
    const saved = plan();
    // The first section carries no power and a later one does: the replay stops before its
    // first sample, so there is no reserve to report. Saying it never went below full would
    // be the most flattering answer possible, from no evidence whatever.
    const ridden = recording(280, {
      unrecordedBetween: { fromMeters: 0, toMeters: saved.sections[0]!.toMeters },
    });
    const replay = replayWorkCapacity(saved, saved.model, ridden);
    expect(replay.samplesReplayed).toBe(0);
    expect(replay.lowestJoules).toBeNull();
    expect(replay.lowestAtSectionId).toBeNull();
    for (const section of saved.sections) expect(replay.perSection.get(section.id)).toBeNull();
    const review = powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: { id: sectionIdFor(98), startedAt: '2027-07-11T05:00:00.000Z' },
      plan: saved,
      recording: ridden,
      courseMeters: 25000,
      basis: frozenBasis,
    });
    expect(review.heldLowestWorkCapacityJoules).toBeNull();
  });

  it('leaves an unrecorded stretch out rather than replaying its zero watts', () => {
    const saved = plan();
    // The same ride twice: once with the middle section unrecorded, once with it genuinely
    // ridden at zero watts. A zero recovers the reserve; a gap stops the replay.
    const gap = recording(500, {
      unrecordedBetween: {
        fromMeters: saved.sections[1]!.fromMeters,
        toMeters: saved.sections[1]!.toMeters,
      },
    });
    const zeros = recording((meters) =>
      meters >= saved.sections[1]!.fromMeters && meters < saved.sections[1]!.toMeters ? 0 : 500,
    );
    expect(heldBySection(saved, gap).get(sectionIdFor(1))).toBeNull();
    expect(heldBySection(saved, zeros).get(sectionIdFor(1))!.watts).toBe(0);
    const replayedGap = replayWorkCapacity(saved, saved.model, gap);
    const replayedZeros = replayWorkCapacity(saved, saved.model, zeros);
    expect(replayedGap.completeToTheFinish).toBe(false);
    expect(replayedGap.perSection.get(sectionIdFor(1))).toBeNull();
    expect(replayedZeros.completeToTheFinish).toBe(true);
    expect(replayedZeros.perSection.get(sectionIdFor(1))).toBeTypeOf('number');
  });

  it('spends nothing on a hard stretch the recording lost its position for', () => {
    const saved = plan();
    const model = saved.model;
    const hardStretch = { fromMeters: 12000, toMeters: 14000 };
    const wattsAt = (meters: number) =>
      meters >= hardStretch.fromMeters && meters < hardStretch.toMeters ? 600 : 150;
    const unplaced = replayWorkCapacity(
      saved,
      model,
      recording(wattsAt, { unplacedBetween: hardStretch }),
    );
    const placed = replayWorkCapacity(saved, model, recording(wattsAt));
    // Placed, the stretch is well above critical power and costs the reserve dearly. With no
    // position it is replayed nowhere at all — and above all not at the start of the course,
    // ahead of the kilometres that were in fact ridden before it.
    expect(placed.lowestJoules).toBeLessThan(model.workCapacityJoules * 0.5);
    expect(unplaced.lowestJoules).toBeGreaterThan(model.workCapacityJoules * 0.9);
    // The ride still reached the finish: it is the positions that went missing, not the ride.
    expect(unplaced.completeToTheFinish).toBe(true);
  });

  it('reads the samples, not the section average, so hard intervals still cost', () => {
    const saved = plan();
    // Alternating well above critical power and coasting, averaging under it: a replay of
    // the average would report a full reserve throughout.
    const intervals = recording((meters) => (Math.floor(meters / 200) % 3 ? 0 : 600));
    const sectionAverage = heldBySection(saved, intervals).get(sectionIdFor(0))!.watts;
    expect(sectionAverage).toBeLessThan(saved.model.criticalPowerWatts);
    const replay = replayWorkCapacity(saved, saved.model, intervals);
    expect(replay.lowestJoules).toBeLessThan(saved.model.workCapacityJoules * 0.9);
    expect(replay.lowestAtSectionId).not.toBeNull();
  });
});

describe('reading in sequence, when the answers come back out of order', () => {
  /** A read whose answer the test decides when, and whether, to hand back. */
  const pending = () => {
    let settle: (value: RacePowerReview) => void = () => {};
    let fail: (cause: Error) => void = () => {};
    const promise = new Promise<RacePowerReview>((resolve, reject) => {
      settle = resolve;
      fail = reject;
    });
    return { fetch: () => promise, settle, fail };
  };
  const named = (title: string) =>
    ({ race: { id: sectionIdFor(1), title, date: '2027-07-11' } }) as RacePowerReview;
  const spy = () => {
    const state = {
      value: null as RacePowerReview | null,
      error: null as string | null,
      loading: false,
    };
    const reader = powerReviewReader({
      setValue: (value) => (state.value = value),
      setError: (error) => (state.error = error),
      setLoading: (loading) => (state.loading = loading),
    });
    return { state, reader };
  };

  it('keeps the first answer out when a second read has already been asked for', async () => {
    const { state, reader } = spy();
    const first = pending();
    const second = pending();
    const reads = [reader.read(first.fetch), reader.read(second.fetch)];
    // The slow first answer lands last, which is the whole bug: a quick second press, or a
    // comparison basis switched twice, used to end on whichever server answered last.
    second.settle(named('second'));
    first.settle(named('first'));
    await Promise.all(reads);
    expect(state.value?.race.title).toBe('second');
    expect(state.loading).toBe(false);
  });

  it('writes nothing once the read has been discarded, whichever way it ends', async () => {
    for (const ending of ['answer', 'error'] as const) {
      const { state, reader } = spy();
      const flight = pending();
      const read = reader.read(flight.fetch);
      // The race, the linked recording or the panel itself has gone: this read is no longer
      // an answer to anything on screen.
      reader.discard();
      if (ending === 'answer') flight.settle(named('stale'));
      else flight.fail(new Error('Stale failure'));
      await read;
      expect(state.value).toBeNull();
      expect(state.error).toBeNull();
      // And it does not clear a busy state that now belongs to the next read.
      expect(state.loading).toBe(true);
    }
  });

  it('lets the newest read through after an older one was discarded', async () => {
    const { state, reader } = spy();
    const old = pending();
    const started = reader.read(old.fetch);
    reader.discard();
    const fresh = pending();
    const current = reader.read(fresh.fetch);
    old.settle(named('another race'));
    fresh.settle(named('this race'));
    await Promise.all([started, current]);
    expect(state.value?.race.title).toBe('this race');
    expect(state.error).toBeNull();
    expect(state.loading).toBe(false);
  });

  it('keeps an older failure from overwriting the answer on screen', async () => {
    const { state, reader } = spy();
    const first = pending();
    const second = pending();
    const reads = [reader.read(first.fetch), reader.read(second.fetch)];
    second.settle(named('second'));
    first.fail(new Error('The first read failed'));
    await Promise.all(reads);
    expect(state.value?.race.title).toBe('second');
    expect(state.error).toBeNull();
  });
});

describe('the comparison as a whole', () => {
  it('states the held average, the sections read and where the reserve went', () => {
    const saved = plan();
    const review = powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: { id: sectionIdFor(98), startedAt: '2027-07-11T05:00:00.000Z' },
      plan: saved,
      recording: recording(280),
      courseMeters: 25000,
      basis: frozenBasis,
    });
    expect(review.sectionsAligned).toBe(saved.sections.length);
    expect(review.heldAverageWatts).toBeCloseTo(280, 0);
    expect(review.plannedAverageWatts).toBe(saved.averageWatts);
    expect(review.plannedLowestAtSectionId).toBe(plannedLowestSectionId(saved));
    expect(review.sections.every((section) => section.plannedSeconds > 0)).toBe(true);
    expect(review.reasons).toEqual([]);
  });

  it('counts a ride well over the plan as over-ridden on its climbs', () => {
    const saved = plan();
    const review = powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: null,
      plan: saved,
      recording: recording(420),
      courseMeters: 25000,
      basis: frozenBasis,
    });
    const climbs = review.sections.filter((section) => section.plannedWatts !== null);
    expect(climbs.every((section) => section.verdict === 'over')).toBe(true);
    expect(climbs.every((section) => section.differenceWatts > 0)).toBe(true);
  });

  it('leaves a section the recording never reached blank', () => {
    const saved = plan();
    const review = powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: null,
      plan: saved,
      recording: recording(260, { meters: 9000 }),
      courseMeters: 25000,
      basis: frozenBasis,
    });
    const last = review.sections.at(-1)!;
    expect(last.heldWatts).toBeNull();
    expect(last.verdict === 'unmeasured' || last.verdict === 'coasted').toBe(true);
    expect(review.sectionsAligned).toBeLessThan(review.sections.length);
  });
});

describe('what the comparison says it rests on', () => {
  it('names the matching rule, the sections read and the shared model', () => {
    const saved = plan();
    const lines = reviewExplanations({
      plan: saved,
      sections: powerReviewFrom({
        race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
        activity: null,
        plan: saved,
        recording: recording(260),
        courseMeters: 25000,
        basis: frozenBasis,
      }).sections,
      recording: recording(260),
      replay: null,
      courseMeters: 25000,
      basis: frozenBasis,
    }).join(' ');
    expect(lines).toContain('by distance along the course, not by elapsed time');
    expect(lines).toContain('left blank rather than filled in');
    expect(lines).toContain('the one this review froze when it was started');
    expect(lines).toContain('not a measurement');
  });

  it('warns when the recording covers a materially different distance', () => {
    const saved = plan();
    const lines = reviewExplanations({
      plan: saved,
      sections: [],
      recording: recording(260, { meters: 40000 }),
      replay: null,
      courseMeters: 25000,
      basis: frozenBasis,
    }).join(' ');
    expect(lines).toContain('approximate');
  });

  it('says when the replay stopped at a gap', () => {
    const saved = plan();
    const lines = reviewExplanations({
      plan: saved,
      sections: [],
      recording: recording(260),
      replay: {
        perSection: new Map(),
        lowestJoules: null,
        lowestAtSectionId: null,
        samplesReplayed: 0,
        completeToTheFinish: false,
      },
      courseMeters: 25000,
      basis: frozenBasis,
    }).join(' ');
    expect(lines).toContain('stops at the first section with no recorded power');
  });
});

describe('the comparison as it reads on the screen', () => {
  const panel = (review: Parameters<typeof PowerReviewPanel>[0]['review']) =>
    renderToStaticMarkup(createElement(PowerReviewPanel, { review, units: 'metric' }));

  const reviewOf = (recorded: RideRecording, courseMeters = 25000) =>
    powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: { id: sectionIdFor(98), startedAt: '2027-07-11T05:00:00.000Z' },
      plan: plan(),
      recording: recorded,
      courseMeters,
      basis: frozenBasis,
    });

  it('puts the power held beside the power the plan asked for', () => {
    const markup = panel(reviewOf(recording(280)));
    expect(markup).toContain('Average power held');
    expect(markup).toContain('280 W');
    expect(markup).toContain('the plan asked for');
    expect(markup).toContain('Sections read');
  });

  it('names each verdict in words, not by colour', () => {
    const markup = panel(reviewOf(recording(430)));
    expect(markup).toContain(ridingVerdictLabels.over);
    expect(markup).toContain('Against the plan');
    expect(markup).toContain('Reserve left');
  });

  it('names a pedalled descent as pedalled and a coasted one as coasted', () => {
    const saved = plan();
    const coasting = saved.sections.find((section) => section.targetWatts === null)!;
    // Ridden at 180 W where the plan asked for nothing, and at 2 W on the rest of that
    // ground: the screen says which, and reports neither as a gap in watts.
    const pedalled = panel(
      reviewOf(
        recording((meters) =>
          meters >= coasting.fromMeters && meters < coasting.toMeters ? 180 : 250,
        ),
      ),
    );
    expect(pedalled).toContain(ridingVerdictLabels.pedalled);
    const coasted = panel(
      reviewOf(
        recording((meters) =>
          meters >= coasting.fromMeters && meters < coasting.toMeters ? 2 : 250,
        ),
      ),
    );
    expect(coasted).toContain(ridingVerdictLabels.coasted);
    expect(coasted).not.toContain(ridingVerdictLabels.pedalled);
  });

  it('says a blank is a section without power, not a zero', () => {
    const markup = panel(reviewOf(recording(260, { meters: 9000 })));
    expect(markup).toContain('not a zero');
    expect(markup).toContain('No power recorded here');
  });

  it('prints every sentence the comparison attaches to itself', () => {
    const review = reviewOf(recording(280));
    const markup = panel(review);
    for (const line of review.explanations) expect(markup).toContain(line.slice(0, 40));
  });

  it('asks for a review with a ride when there is nothing to compare', () => {
    const markup = panel({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: null,
      sections: [],
      plannedSeconds: null,
      heldSeconds: null,
      plannedAverageWatts: null,
      heldAverageWatts: null,
      model: null,
      plannedLowestWorkCapacityJoules: null,
      heldLowestWorkCapacityJoules: null,
      plannedLowestAtSectionId: null,
      heldLowestAtSectionId: null,
      sectionsAligned: 0,
      comparedAgainst: 'frozen',
      frozenAt: null,
      planChangedSinceFreeze: false,
      snapshotIsLate: false,
      withoutSnapshot: true,
      reasons: ['Start the race review and link the ride you recorded.'],
      explanations: [],
    });
    expect(markup).toContain('No power to compare yet');
    expect(markup).toContain('Start the race review');
  });
});

describe('the plan a review holds', () => {
  it('reads a plan as changed only when a figure the comparison uses moved', () => {
    const frozen = plan();
    expect(planChangedSince(frozen, plan())).toBe(false);
    // A new sentence beside the same targets is not a different plan.
    expect(planChangedSince(frozen, { ...plan(), explanations: ['reworded'] })).toBe(false);
    expect(planChangedSince(frozen, null)).toBe(true);
    const harder = {
      ...frozen,
      sections: frozen.sections.map((section, index) =>
        index === 0 && section.targetWatts
          ? { ...section, targetWatts: { low: 999, high: 1000 } }
          : section,
      ),
    };
    expect(planChangedSince(frozen, harder)).toBe(true);
    expect(planChangedSince(frozen, { ...plan(), objective: 'fastest' as const })).toBe(true);
  });

  it('calls a freeze late only when the review started well after the race', () => {
    expect(snapshotCameLate('2027-07-11', '2027-07-11T19:00:00.000Z')).toBe(false);
    expect(snapshotCameLate('2027-07-11', '2027-07-12T19:00:00.000Z')).toBe(false);
    expect(snapshotCameLate('2027-07-11', '2027-07-20T09:00:00.000Z')).toBe(true);
  });

  it('says first which plan it compares against, and never softens a what-if', () => {
    const frozen = reviewExplanations({
      plan: plan(),
      sections: [],
      recording: recording(280),
      replay: null,
      courseMeters: 25000,
      basis: frozenBasis,
    }).join(' ');
    expect(frozen).toContain('cannot change what this says was planned');
    expect(frozen).not.toContain('what-if');

    const whatIf = reviewExplanations({
      plan: plan(),
      sections: [],
      recording: recording(280),
      replay: null,
      courseMeters: 25000,
      basis: { ...frozenBasis, against: 'current' as const },
    }).join(' ');
    expect(whatIf).toContain('This is a what-if, not the record');
    expect(whatIf).toContain('the plan saved now');

    const legacy = reviewExplanations({
      plan: plan(),
      sections: [],
      recording: recording(280),
      replay: null,
      courseMeters: 25000,
      basis: {
        ...frozenBasis,
        against: 'current' as const,
        withoutSnapshot: true,
        frozenAt: null,
      },
    }).join(' ');
    expect(legacy).toContain('froze no pacing plan');
  });

  it('warns when the freeze was late or the saved plan has moved since', () => {
    const late = reviewExplanations({
      plan: plan(),
      sections: [],
      recording: recording(280),
      replay: null,
      courseMeters: 25000,
      basis: { ...frozenBasis, snapshotIsLate: true, planChangedSinceFreeze: true },
    }).join(' ');
    expect(late).toContain('more than two days after the race');
    expect(late).toContain('differs from the frozen one');
  });
});

describe('the frozen plan on the screen', () => {
  const reviewAgainst = (basis: Parameters<typeof powerReviewFrom>[0]['basis']) =>
    powerReviewFrom({
      race: { id: sectionIdFor(99), title: 'Gran Fondo', date: '2027-07-11' },
      activity: { id: sectionIdFor(98), startedAt: '2027-07-11T05:00:00.000Z' },
      plan: plan(),
      recording: recording(280),
      courseMeters: 25000,
      basis,
    });

  it('offers the what-if beside the record, and names which is showing', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        review: reviewAgainst(frozenBasis),
        units: 'metric',
        against: 'frozen' as const,
        onAgainst: () => {},
      }),
    );
    expect(markup).toContain('The plan this review froze');
    expect(markup).toContain('What if: the plan saved now');
    expect(markup).toContain('2027-07-11');
  });

  it('offers no choice when the review froze no plan at all', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        review: reviewAgainst({
          ...frozenBasis,
          against: 'current' as const,
          withoutSnapshot: true,
          frozenAt: null,
        }),
        units: 'metric',
      }),
    );
    expect(markup).toContain('froze no pacing plan');
    expect(markup).not.toContain('What if: the plan saved now');
  });

  it('marks a late freeze and a plan that has moved since', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        review: reviewAgainst({
          ...frozenBasis,
          snapshotIsLate: true,
          planChangedSinceFreeze: true,
        }),
        units: 'metric',
        against: 'frozen' as const,
        onAgainst: () => {},
      }),
    );
    expect(markup).toContain('more than two days after the race');
    expect(markup).toContain('differs from the frozen one');
  });

  /**
   * The what-if shows the plan saved now. Caveats about the frozen plan would point at
   * figures that are not on the screen, so they are kept for the basis they describe. The
   * assumptions list below still carries the full statement either way.
   */
  it('keeps the warnings about the frozen plan off the what-if', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        review: reviewAgainst({
          ...frozenBasis,
          against: 'current' as const,
          snapshotIsLate: true,
          planChangedSinceFreeze: true,
        }),
        units: 'metric',
        against: 'current' as const,
        onAgainst: () => {},
      }),
    );
    expect(markup).toContain('What if: the plan saved now, not the pacing plan this review froze');
    expect(markup).not.toContain('Started more than two days after the race');
    expect(markup).not.toContain('differs from the frozen one');
    expect(markup).toContain('What this comparison assumes');
  });

  it('reads the freeze date in the review’s own zone, as the rest of the tab does', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        // Just past midnight in Paris, still the previous day in UTC.
        review: reviewAgainst({ ...frozenBasis, frozenAt: '2027-07-12T23:30:00.000Z' }),
        units: 'metric',
        timezone: 'Europe/Paris',
      }),
    );
    // The same format the tab already uses for the race plan it froze, in the same zone.
    expect(markup).toContain('The pacing plan this review froze on 13 Jul.');
    // The exact instant stays in the assumptions, labelled UTC, as the record of it.
    expect(markup).toContain('Frozen 2027-07-12 23:30 UTC.');
  });

  it('keeps the panel and its choice on screen while the other plan is read', () => {
    const markup = renderToStaticMarkup(
      createElement(PowerReviewPanel, {
        review: reviewAgainst(frozenBasis),
        units: 'metric',
        against: 'frozen' as const,
        onAgainst: () => {},
        busy: true,
      }),
    );
    expect(markup).toContain('aria-busy="true"');
    expect(markup).toContain('What if: the plan saved now');
    expect(markup).toContain('Average power held');
  });
});
