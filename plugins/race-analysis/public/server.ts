export { readFueling, assertFuelingAccess } from '../fueling-read';
import type { RaceScenario, WorkspaceState } from '@athlete-panel/contracts';
import type { Transaction } from '../../../packages/host/src/db';
import { findRaceEvent } from '../../training/public/server';
import { estimateCourse } from '../estimate';
import { readAsset, readCourse, readReferences } from '../repository';
import { scenarioReviewOutcome } from '../scenario-review';
import { sectionsFromEnds } from '../section-layout';

export { readAgentOverview } from '../agent-overview';
export { scenarioBasedOn } from '../scenarios';

export async function readRaceCourseSummary(raceId: string, tx: Transaction) {
  if (!(await findRaceEvent(raceId, tx))) return null;
  const saved = await readCourse(raceId, tx, null);
  const course = saved.assetId ? await readAsset(saved.assetId, tx) : null;
  if (!course) return null;
  const sections = sectionsFromEnds(course.analysis.points, saved.sections);
  const { estimate, estimateReasons, references } = estimateCourse(
    { ...course.analysis, sections },
    saved.terrain,
    saved.sectionTerrain,
    await readReferences(raceId, tx),
  );
  const { distanceMeters, ascentMeters, descentMeters } = course.analysis;
  return {
    courseId: course.id,
    distanceMeters,
    ascentMeters,
    descentMeters,
    terrain: saved.terrain,
    sections: sections.map(({ id, ...section }) => ({
      ...section,
      terrain: saved.sectionTerrain[id] ?? saved.terrain,
    })),
    estimate,
    estimateReasons,
    references: references.map((reference) => ({
      id: reference.id,
      distanceMeters: reference.distanceMeters,
      ascentMeters: reference.ascentMeters,
      durationSeconds: reference.durationSeconds,
      terrain: reference.terrain,
      hasGaps: reference.hasGaps,
      predictedSeconds: reference.predictedSeconds,
    })),
  };
}

export async function readRaceReferencesWithoutCourse(raceId: string, tx: Transaction) {
  const references = await readReferences(raceId, tx);
  return references.map(
    ({ id, distanceMeters, ascentMeters, durationSeconds, terrain, hasGaps }) => ({
      id,
      distanceMeters,
      ascentMeters,
      durationSeconds,
      terrain,
      hasGaps,
    }),
  );
}

export async function readRaceScenarioOutcomes(
  scenarios: readonly RaceScenario[],
  state: WorkspaceState,
  tx: Transaction,
) {
  const carryInputs = {
    products: state.profile?.nutrition?.products ?? [],
    carryCapacityMillilitres: state.profile?.nutrition?.carryCapacityMillilitres ?? null,
  };
  const courseByRaceId = new Map<string, Awaited<ReturnType<typeof readRaceCourseSummary>>>();
  const outcomes = [];
  for (const scenario of scenarios) {
    if (!courseByRaceId.has(scenario.eventId))
      courseByRaceId.set(scenario.eventId, await readRaceCourseSummary(scenario.eventId, tx));
    const course = courseByRaceId.get(scenario.eventId);
    outcomes.push(
      scenarioReviewOutcome(
        scenario,
        state.racePlans.find((plan) => plan.eventId === scenario.eventId)!,
        {
          courseId: course?.courseId ?? null,
          estimate: course?.estimate ?? null,
          sections: course?.sections ?? [],
        },
        state.events.find((event) => event.id === scenario.eventId)!,
        state.profile?.units ?? 'metric',
        carryInputs,
      ),
    );
  }
  return outcomes;
}

export { recordingGpx, decodeRecording, decodeStoredRoute } from '../parse';
export { checkRaceEfforts, applyRaceEfforts } from '../agent-efforts';

export { matchingIdentity } from '../past-race-matches';
export { inspectPastRaces, simulatePastRace, assertNoCourseDependents } from '../past-races';
export { simulateRaceResult, simulateRaceFeedback } from '../agent-results';
export {
  readRecordingCoverage,
  readRaceIntervals,
  readRaceSplits,
  verifySplitEvidence,
} from '../recording-coverage';
export { calculateSplits } from '../recorded-splits';
export { readRaceHistory } from '../race-history';
export { agentMatches, simulateRaceLinks, storeRecordedRoutes } from '../race-links';
export { simulateRaceImport } from '../race-import';
export { readRaceComparison, comparisonOptions } from '../race-comparison';
