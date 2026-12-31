import { createHash, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  commandSchema,
  emptyWorkspace,
  nutritionProfileSchema,
  proposalSubmissionSchema,
  type Command,
  type CommandInput,
  type CourseSection,
  type WorkspaceState,
} from '../../packages/contracts/src';
import { applyCommands, effectiveDate } from '../../plugins/training/engine';
import { automaticActivityMatches } from '../../plugins/training/activity-matching';
import { chartsSummary } from '../../plugins/charts/summary';
import { nightRows, nightState } from '../../plugins/charts/resting-heart-rate-hrv';
import { dailyLoads, loadSentence } from '../../plugins/charts/training-load';
import { parseTrack } from '../../plugins/race-analysis/parse';
import { analyzeTrack } from '../../plugins/race-analysis/geometry';
import { estimateCourse, type ReferenceFacts } from '../../plugins/race-analysis/estimate';
import { raceCardContent } from '../../plugins/race-analysis/race-card';
import { stationArrivals } from '../../plugins/race-analysis/race-day';
import { carryPlan } from '../../plugins/race-analysis/carry';
import { scenarioOutdatedReasons } from '../../plugins/race-analysis/scenarios';
import { taperAndRecoveryDays } from '../../plugins/race-analysis/race-season';
import { takenTotals } from '../../plugins/race-analysis/rehearsal';
import { analyzeWorkout } from '../../personal-plugins/cycling-zwo-export/convert';
import { buildTrainerPlan } from '../../personal-plugins/trainer-control/timeline';
import {
  buildDemoNotes,
  buildDemoNutritionProfile,
  buildDemoPhases,
  buildDemoWorkoutCommands,
  DEMO_PROFILE_FTP_WATTS,
  demoProfileDate,
  DEMO_PROFILE_MAX_HR_BPM,
  DEMO_PROFILE_RESTING_HR_BPM,
  stepTotalSeconds,
} from '../../scripts/lib/demo-plan';
import {
  addUtcDays,
  buildDemoActivities,
  buildDemoHealthRecords,
  DEMO_HISTORY_DAYS,
} from '../../scripts/lib/demo-history';
import {
  buildDemoCourseGpx,
  buildDemoRacePlanCommand,
  buildDemoRaceScenarios,
  buildDemoRaceStations,
  buildDemoReferenceEfforts,
  buildDemoRehearsalCommand,
  DEMO_COURSE_FILENAME,
  DEMO_RACE_TITLE,
} from '../../scripts/lib/demo-race';
import { buildDemoProposalSubmission } from '../../scripts/lib/demo-proposal';

const FIXED_TODAY = '2026-10-21'; // Wednesday
const FIXED_MONDAY = '2026-10-19';
const day = (offset: number) => addUtcDays(FIXED_MONDAY, offset);

function analyzeDemoCourseAndReferences() {
  const courseTrack = analyzeTrack(
    parseTrack(
      { name: DEMO_COURSE_FILENAME, bytes: Buffer.from(buildDemoCourseGpx(), 'utf8') },
      'course',
    ),
  );
  const sections: CourseSection[] = courseTrack.sections.map((section, index) => ({
    ...section,
    id: `50000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
  }));
  const refFacts: ReferenceFacts[] = buildDemoReferenceEfforts().map((ref, index) => {
    const analysis = analyzeTrack(
      parseTrack({ name: ref.filename, bytes: Buffer.from(ref.gpx, 'utf8') }, 'reference'),
    );
    return {
      id: `60000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      assetId: `70000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`,
      title: ref.title,
      filename: ref.filename,
      distanceMeters: analysis.distanceMeters,
      ascentMeters: analysis.ascentMeters,
      durationSeconds: analysis.movingSeconds!,
      durationSource: 'file',
      terrain: ref.terrain,
      hasGaps: analysis.hasGaps,
    };
  });
  const estimateResult = estimateCourse({ ...courseTrack, sections }, 3, {}, refFacts);
  return { courseTrack, sections, refFacts, estimateResult };
}

function buildSimulatedDemoWorkspace(today = FIXED_TODAY) {
  const nutrition = nutritionProfileSchema.parse(buildDemoNutritionProfile());
  const health = buildDemoHealthRecords(today);
  const activities = buildDemoActivities({ today, day, publicDemo: true });
  const { courseTrack, sections, estimateResult } = analyzeDemoCourseAndReferences();
  const estimate = estimateResult.estimate!;
  const planId = randomUUID();
  const raceId = randomUUID();
  const courseId = randomUUID();
  const rehearsalWorkoutId = randomUUID();
  const stations = buildDemoRaceStations(courseTrack.distanceMeters);

  const createCommands: CommandInput[] = [
    {
      action: 'profile.set',
      expectedRevision: null,
      values: {
        displayName: 'Alex Morgan',
        timezone: 'Europe/Paris',
        units: 'metric',
        goals: `Build consistent aerobic cycling and trail volume for ${DEMO_RACE_TITLE}.`,
        ftpWatts: DEMO_PROFILE_FTP_WATTS,
        restingHeartRateBpm: DEMO_PROFILE_RESTING_HR_BPM,
        maxHeartRateBpm: DEMO_PROFILE_MAX_HR_BPM,
        nutrition,
      },
    },
    {
      action: 'plan.create',
      values: { id: planId, title: 'Build a steady foundation', startDate: day(0) },
    },
    ...buildDemoWorkoutCommands({
      today,
      day,
      planId,
      publicDemo: true,
      rehearsalWorkoutId,
    }),
    ...buildDemoPhases(day).map((values) => ({ action: 'period.create' as const, values })),
    {
      action: 'event.create',
      values: { id: raceId, title: DEMO_RACE_TITLE, date: day(20), kind: 'race', priority: 'A' },
    },
    ...buildDemoNotes(day).map((values) => ({ action: 'note.create' as const, values })),
    buildDemoRacePlanCommand({
      eventId: raceId,
      courseId,
      sections,
      totalMeters: courseTrack.distanceMeters,
    }),
    ...buildDemoRaceScenarios({ eventId: raceId, courseId, stations, estimate }),
  ];

  const initial: WorkspaceState = {
    ...emptyWorkspace(),
    health,
    activities,
  };
  const run = (prev: WorkspaceState, cmds: CommandInput[]) =>
    applyCommands(
      prev,
      cmds.map((cmd) => commandSchema.parse(cmd)),
      { actor: 'owner' },
    ).state;
  const step1 = run(initial, createCommands);
  const matches = automaticActivityMatches(step1, new Set(activities.map((a) => a.id)), today);
  const step2 = applyCommands(step1, matches, { actor: 'owner', linkMethod: 'automatic' }).state;
  const state = run(step2, [
    buildDemoRehearsalCommand({ eventId: raceId, workoutId: rehearsalWorkoutId }),
  ]);

  return {
    state,
    nutrition,
    courseTrack,
    sections,
    estimate,
    courseId,
  };
}

it.each([
  ['2026-12-13T23:30:00Z', '2026-12-14'],
  ['2026-06-14T22:30:00Z', '2026-06-15'],
  ['2026-12-13T22:30:00Z', '2026-12-13'],
  ['2026-06-17T12:00:00Z', '2026-06-17'],
])('anchors demo history to the profile day at %s', (instant, day) => {
  expect(demoProfileDate(new Date(instant))).toBe(day);
});

describe('demo synthetic GPX course and finish estimate', () => {
  it('builds a compact non-circular mountain trail GPX with varied climbs and clean analysis', () => {
    const gpx = buildDemoCourseGpx();
    const bytes = Buffer.from(gpx, 'utf8');
    expect(bytes.byteLength).toBeLessThan(40_000);

    const parsed = parseTrack({ name: DEMO_COURSE_FILENAME, bytes }, 'course');
    expect(parsed.format).toBe('gpx');
    expect(parsed.points.length).toBeGreaterThanOrEqual(150);
    expect(parsed.points.length).toBeLessThanOrEqual(300);

    const track = analyzeTrack(parsed);
    expect(track.hasGaps).toBe(false);
    expect(track.elevationCoverage).toBe(1);
    expect(track.warnings).toEqual([]);
    expect(track.distanceMeters).toBeGreaterThan(24_000);
    expect(track.distanceMeters).toBeLessThan(33_000);
    expect(track.ascentMeters!).toBeGreaterThan(1100);
    expect(track.sectionLayout).toBe('terrain');
    expect(track.sections.length).toBeGreaterThanOrEqual(4);
    expect(track.sections.some((section) => (section.ascentMeters ?? 0) > 400)).toBe(true);
    expect(track.sections.some((section) => (section.descentMeters ?? 0) > 400)).toBe(true);

    // Route geometry must be clearly non-circular (high radial variation from centroid).
    const meanLat = track.points.reduce((sum, pt) => sum + pt.latitude, 0) / track.points.length;
    const meanLon = track.points.reduce((sum, pt) => sum + pt.longitude, 0) / track.points.length;
    const cosLat = Math.cos((meanLat * Math.PI) / 180);
    const radii = track.points.map((pt) =>
      Math.hypot(pt.latitude - meanLat, (pt.longitude - meanLon) * cosLat),
    );
    const meanRadius = radii.reduce((sum, r) => sum + r, 0) / radii.length;
    const stdRadius = Math.sqrt(
      radii.reduce((sum, r) => sum + (r - meanRadius) ** 2, 0) / radii.length,
    );
    expect(stdRadius / meanRadius).toBeGreaterThan(0.25);
  });

  it('produces 4 distinct reference efforts and a realistic finish estimate', () => {
    const refs = buildDemoReferenceEfforts();
    expect(refs).toHaveLength(4);
    expect(
      new Set(refs.map((ref) => createHash('sha256').update(ref.gpx).digest('hex'))).size,
    ).toBe(4);

    const { estimateResult } = analyzeDemoCourseAndReferences();
    expect(estimateResult.estimateReasons).toEqual([]);
    expect(estimateResult.estimate).not.toBeNull();
    expect(estimateResult.estimate!.referenceCount).toBe(4);
    expect(estimateResult.estimate!.seconds).toBeGreaterThan(2.5 * 3600);
    expect(estimateResult.estimate!.seconds).toBeLessThan(5 * 3600);
    expect(estimateResult.estimate!.climbSecondsPer100m).toBeLessThan(200);
    expect(estimateResult.references.every((ref) => ref.predictedSeconds !== null)).toBe(true);
  });
});

describe('demo workspace builders, charts, race plan and sample proposal', () => {
  it.each([0, 1, 2, 3, 4, 5, 6])(
    'matches only elapsed days when the demo resets on weekday %i (Monday = 0)',
    (weekday) => {
      const today = day(weekday);
      const { state } = buildSimulatedDemoWorkspace(today);
      const linked = new Set<string>();
      expect(state.activities.every((a) => a.localDate < today)).toBe(true);
      for (const workout of state.workouts) {
        const date = effectiveDate(workout, state.plans)!;
        if (date >= today) {
          expect(workout.completion).toBeNull();
        } else if (date === day(-5)) {
          expect(workout.completion?.source).toBe('manual');
        } else {
          const activity = state.activities.find((a) => a.id === workout.completion?.activityId);
          expect(activity).toMatchObject({ localDate: date, sport: workout.sport });
          expect(workout.completion).toMatchObject({
            source: 'garmin',
            linkMethod: 'automatic',
            performedDate: date,
            durationSeconds: activity!.durationSeconds,
            distanceMeters: activity!.distanceMeters,
          });
          linked.add(activity!.id);
        }
      }
      expect(linked.size).toBe(4 + [0, 1, 2, 3, 5].filter((offset) => offset < weekday).length);
      const partial = state.workouts.filter((w) => w.completion?.status === 'partial');
      expect(partial).toHaveLength(1);
      expect(partial[0].completion).toMatchObject({
        performedDate: weekday >= 2 ? day(1) : day(-12),
        reason: expect.stringContaining('two of the three intervals'),
        durationSeconds: 2880,
      });
      expect(state.activities.some((a) => !linked.has(a.id))).toBe(true);
      if (weekday > 4) {
        const friday = state.activities.find((a) => a.localDate === day(4))!;
        expect(linked.has(friday.id)).toBe(false);
      }
    },
  );

  it('preserves Easy miles, validates strength/completed workouts, phases and storage caps', () => {
    expect(DEMO_PROFILE_RESTING_HR_BPM).toBeLessThan(DEMO_PROFILE_MAX_HR_BPM);
    const { state } = buildSimulatedDemoWorkspace();
    expect(state.health).toHaveLength(DEMO_HISTORY_DAYS * 7);
    expect(state.activities.length).toBeGreaterThanOrEqual(25);
    expect(state.activities.every((a) => a.localDate <= FIXED_TODAY)).toBe(true);

    const easyMiles = state.workouts.find(
      (w) => w.title === 'Easy miles' && w.schedule.kind === 'plan' && w.schedule.day === 1,
    );
    expect(easyMiles).toBeDefined();
    expect(easyMiles!.completion).toMatchObject({
      status: 'completed',
      source: 'garmin',
      linkMethod: 'automatic',
    });
    expect(analyzeWorkout(easyMiles!, DEMO_PROFILE_FTP_WATTS).ok).toBe(true);
    expect(buildTrainerPlan(easyMiles!, DEMO_PROFILE_FTP_WATTS).ok).toBe(true);

    expect(taperAndRecoveryDays(state.periods, day(20))).toEqual({
      taperDays: 6,
      recoveryDays: 7,
    });

    const trainingRecordCount =
      state.plans.length +
      state.workouts.length +
      state.notes.length +
      state.events.length +
      state.periods.length +
      state.racePlans.length +
      state.rehearsals.length +
      state.raceScenarios.length +
      state.raceReviews.length +
      state.injuries.length;
    expect(trainingRecordCount).toBeLessThan(120);
    expect(Buffer.byteLength(JSON.stringify(state), 'utf8')).toBeLessThan(500_000);
  });
});

describe('demo race card, scenarios and charts', () => {
  it('populates race card, scenarios, rehearsal, RHR/HRV usual ranges, and 7d/42d TRIMP load', () => {
    const { state, nutrition, courseTrack, sections, estimate, courseId } =
      buildSimulatedDemoWorkspace();

    const racePlan = state.racePlans[0]!;
    const timing = stationArrivals(estimate, sections, racePlan);
    const carry = carryPlan(
      timing,
      racePlan.nutrition,
      nutrition.products,
      nutrition.carryCapacityMillilitres,
    );
    expect(carry).not.toBeNull();
    expect(carry!.legs.some((leg) => leg.waterOverCapacity)).toBe(false);
    expect(timing.stations.every((s) => (s.cutoffMarginSeconds ?? 0) > 0)).toBe(true);

    const card = raceCardContent({
      racePlan,
      course: {
        id: courseId,
        filename: DEMO_COURSE_FILENAME,
        format: 'gpx',
        bytes: Buffer.byteLength(buildDemoCourseGpx(), 'utf8'),
        importedAt: '2026-10-21T00:00:00.000Z',
        analysis: courseTrack,
      },
      raceDay: timing,
      carry,
      products: nutrition.products,
      units: 'metric',
    });
    expect(card.warning).toBeNull();
    expect(card.expectedFinish).not.toBeNull();
    for (const scenario of state.raceScenarios) {
      expect(scenarioOutdatedReasons(racePlan, courseId, estimate, scenario, 'metric')).toEqual([]);
    }
    const rehearsalTotals = takenTotals(
      state.rehearsals[0]!.items,
      state.rehearsals[0]!.extraFluidMillilitres,
      7680,
    );
    expect(rehearsalTotals.carbohydrateGramsPerHour).toBeGreaterThan(50);
    expect(rehearsalTotals.fluidMillilitres).toBeGreaterThan(1000);

    const weekStart = addUtcDays(FIXED_MONDAY, -11 * 7);
    const rhrSummary = chartsSummary(state, {
      template: 'resting-heart-rate-hrv',
      weekStart,
      weeks: 12,
    });
    expect(
      nightState(
        nightRows(rhrSummary, 'restingHeartRateBpm', FIXED_TODAY),
        'restingHeartRateBpm',
        FIXED_TODAY,
      ).sentence,
    ).toContain('usual range');
    expect(
      nightState(
        nightRows(rhrSummary, 'hrvMilliseconds', FIXED_TODAY),
        'hrvMilliseconds',
        FIXED_TODAY,
      ).sentence,
    ).toContain('usual range');

    const loadSummary = chartsSummary(state, {
      template: 'estimated-training-load',
      weekStart,
      weeks: 12,
    });
    const loads = dailyLoads(
      loadSummary,
      {
        restingHeartRateBpm: DEMO_PROFILE_RESTING_HR_BPM,
        maxHeartRateBpm: DEMO_PROFILE_MAX_HR_BPM,
      },
      FIXED_TODAY,
    );
    expect(loadSentence(loads, FIXED_TODAY)).toMatch(
      /Last 7 days average \d+ a day, (above|below|the same as) your 42-day average of \d+\./,
    );
  });
});

describe('demo sample agent proposal', () => {
  it('previews the three README edits without changing the saved workouts', () => {
    const { state } = buildSimulatedDemoWorkspace();
    const submission = buildDemoProposalSubmission({
      context: state,
      day,
      contextDigest: 'a'.repeat(64),
      idempotencyKey: randomUUID(),
      includeZwiftRequirement: true,
    });
    expect(() => proposalSubmissionSchema.parse(submission)).not.toThrow();

    const simulated = applyCommands(state, submission.commands as Command[], { actor: 'agent' });
    expect(simulated.changes).toHaveLength(3);
    const workoutOn = (workspace: WorkspaceState, offset: number) =>
      workspace.workouts.find((w) => effectiveDate(w, workspace.plans) === day(offset))!;
    expect(workoutOn(state, 10)).toMatchObject({ durationSeconds: 2700, distanceMeters: 7500 });
    expect(workoutOn(simulated.state, 10)).toMatchObject({
      title: 'Easy run',
      durationSeconds: 1800,
      distanceMeters: 5000,
    });
    expect(simulated.state.notes).toContainEqual(
      expect.objectContaining({
        title: 'Rest day',
        body: 'Take the day off before Saturday’s ride.',
        schedule: { kind: 'independent', date: day(11) },
      }),
    );
    const original = workoutOn(state, 12);
    const ride = workoutOn(simulated.state, 12);
    expect(original).toMatchObject({ durationSeconds: 8400, distanceMeters: 62_000 });
    expect(stepTotalSeconds(original.steps)).toBe(original.durationSeconds);
    expect(ride).toMatchObject({
      title: 'Long endurance ride',
      durationSeconds: 7200,
      distanceMeters: 55_000,
    });
    expect(stepTotalSeconds(ride.steps)).toBe(ride.durationSeconds);
    expect(submission.requirements?.zwiftWorkoutIds).toEqual([ride.id]);
    expect(analyzeWorkout(ride, DEMO_PROFILE_FTP_WATTS).ok).toBe(true);
    expect(buildTrainerPlan(ride, DEMO_PROFILE_FTP_WATTS).ok).toBe(true);
  });
});
